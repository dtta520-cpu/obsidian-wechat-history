import { imageUrl, imageReferenceId } from './article-format.mjs';

// Locate only the sized Markdown embeds emitted by the archive formatter.
// Preserve the original bytes outside the destination, including line endings.
export function remoteEmbeds(text, failedImageIds) {
  const allowed = failedImageIds && new Set(failedImageIds);
  const refs = [];
  const header = text.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0].length || 0;
  let fence = '';
  for (const line of text.matchAll(/[^\n]+/g)) {
    if (line.index < header) continue;
    const marker = line[0].match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
      continue;
    }
    if (fence) continue;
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

export async function repairImages(text, result, save, checkStop) {
  const refs = remoteEmbeds(text, result.failedImageIds);
  const replacements = new Map();
  const failed = new Set();
  for (const { id, url } of refs) {
    checkStop();
    if (replacements.has(id) || failed.has(id)) continue;
    try { replacements.set(id, await save(url)); }
    catch (error) {
      if (error.code === 'CANCELLED') throw error;
      failed.add(id);
    }
  }
  let offset = 0, output = '', repaired = 0;
  for (const { id, start, end } of refs) {
    if (!replacements.has(id)) continue;
    output += text.slice(offset, start) + replacements.get(id);
    offset = end;
    repaired++;
  }
  const warnings = (result.warnings || []).filter(code => !/^IMAGE_/.test(code)
    || ['IMAGE_HOST_NOT_ALLOWED', 'IMAGE_URL_INVALID', 'IMAGE_REMOTE_ONLY'].includes(code));
  if (failed.size) warnings.push('IMAGE_FAILED');
  return { text: output + text.slice(offset), repaired, failed: failed.size,
    result: { ...result, warnings, imagesSaved: (result.imagesSaved || 0) + repaired, failedImageIds: [...failed] } };
}
