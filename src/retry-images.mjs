import { fingerprint, stopBatch } from './core.mjs';
import { formatArticle, imageUrl, imageReferenceId } from './article-format.mjs';

const extensions = ['jpg', 'png', 'gif', 'webp', 'avif'];
export const imageKey = url => fingerprint(url).slice(0, 24);
export function imageNames(url) {
  const key = imageKey(url);
  return extensions.map(ext => `${key}.${ext}`);
}

// Inspect only embeds in article Markdown. Never interpret frontmatter, code
// examples, or arbitrary paths in a synced note as destinations for writes.
function* bodyLines(text) {
  const header = text.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0].length || 0;
  let fence = '';
  for (const line of text.matchAll(/[^\n]+/g)) {
    if (line.index < header) continue;
    const marker = line[0].match(/^\s*(?:>\s*)*(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
      continue;
    }
    if (!fence && line[0].includes('![')) yield line;
  }
}

export function remoteEmbeds(text, failedImageIds) {
  const allowed = failedImageIds && new Set(failedImageIds);
  const refs = [];
  for (const line of bodyLines(text)) {
    const pattern = /`+[^`]*`+|!\[(?:[^\]\r\n]*\|)?\d{1,3}\]\((https:\/\/[^\s)]+)\)/g;
    for (const match of line[0].matchAll(pattern)) {
      if (!match[1]) continue;
      let url;
      try { url = imageUrl(match[1]).href; } catch { continue; }
      const id = imageReferenceId(url);
      if (allowed && !allowed.has(id)) continue;
      const end = line.index + match.index + match[0].length - 1;
      refs.push({ id, url, start: end - match[1].length, end });
    }
  }
  return refs;
}

export function localEmbeds(text) {
  const refs = [];
  for (const line of bodyLines(text)) {
    const pattern = /`+[^`]*`+|!\[[^\]\r\n]*\]\((?:\.\/)?(?:附件|%E9%99%84%E4%BB%B6)\/([a-f0-9]{24}\.(?:jpg|png|gif|webp|avif))\)|!\[\[(?:附件\/)?([a-f0-9]{24}\.(?:jpg|png|gif|webp|avif))(?:\|[^\]]*)?\]\]/gi;
    for (const match of line[0].matchAll(pattern)) {
      const name = match[1] || match[2];
      if (!name) continue;
      const start = line.index + match.index + (match[1] ? match[0].length - name.length - 1 : match[0].indexOf(name));
      refs.push({ name, start, end: start + name.length });
    }
  }
  return refs;
}

export function imageInventory(text, exists) {
  const imageFiles = [], missingImages = [];
  for (const name of new Set(localEmbeds(text).map(ref => ref.name))) {
    (exists(name) ? imageFiles : missingImages).push(name);
  }
  return { imageFiles, imagesSaved: imageFiles.length, missingImages };
}

// Recover a lost local attachment only from the verified source article,
// matching the original URL fingerprint. Never persist the source image URLs.
export async function originalImages(html, article, account, stop) {
  const urls = new Map();
  await formatArticle({ html, article, account, stop, saveImage: async url => {
    urls.set(imageKey(url), url);
    urls.set(imageReferenceId(url).slice(0, 24), url);
    return url;
  } });
  return urls;
}

export async function repairImages(text, result, save, checkStop, lost = [], originals = new Map()) {
  // 0.5.x only recorded image errors. For purely local losses avoid touching
  // unrelated remote images, including intentionally remote-only archives.
  const legacy = result.warnings?.some(code => /^IMAGE_/.test(code)
    && !['IMAGE_HOST_NOT_ALLOWED', 'IMAGE_URL_INVALID', 'IMAGE_REMOTE_ONLY'].includes(code));
  const refs = remoteEmbeds(text, result.failedImageIds ?? (legacy ? undefined : []));
  const replacements = new Map();
  const failed = new Set();
  const missing = new Set();
  for (const ref of lost) {
    const url = originals.get(ref.name.split('.')[0]);
    if (!url) { missing.add(ref.name); continue; }
    refs.push({ ...ref, id: imageReferenceId(url), url });
  }
  const edits = [];
  let repaired = 0;
  for (const ref of refs) {
    checkStop();
    const { id, url, start, end, name } = ref;
    if (!replacements.has(id)) {
      try { replacements.set(id, await save(url)); }
      catch (error) {
        if (stopBatch(error)) throw error;
        replacements.set(id, null);
      }
    }
    const dest = replacements.get(id);
    if (!dest) { if (name) missing.add(name); else failed.add(id); continue; }
    const replacement = name ? dest.slice('附件/'.length) : dest;
    if (text.slice(start, end) !== replacement) edits.push({ start, end, replacement });
    repaired++;
  }
  let offset = 0, output = '';
  for (const { start, end, replacement } of edits.sort((a, b) => a.start - b.start)) {
    output += text.slice(offset, start) + replacement;
    offset = end;
  }
  const warnings = (result.warnings || []).filter(code => !/^IMAGE_/.test(code)
    || ['IMAGE_HOST_NOT_ALLOWED', 'IMAGE_URL_INVALID', 'IMAGE_REMOTE_ONLY'].includes(code));
  if (failed.size) warnings.push('IMAGE_FAILED');
  return { text: output + text.slice(offset), repaired, failed: failed.size + missing.size,
    result: { ...result, warnings, failedImageIds: [...failed], missingImages: [...missing] } };
}
