import { getFrontMatterInfo, parseYaml } from 'obsidian';
import { noteName } from '../src/article-format.mjs';
import { validNotePath } from '../src/archive-index.mjs';
import { emptyBody, imageHeaderMatches } from '../src/integrity.mjs';
import { imageInventory, pendingImages } from '../src/retry-images.mjs';
import { ProbeError } from '../src/core.mjs';

// Only for local Vault reads. Never use this window for network requests.
export const LOCAL_READS = 8;
const NOTE_SUFFIX = /\[[0-9a-f]{10}\]\.md$/;
const INDEX = /^(?:公众号归档索引|单篇归档索引|合集-.* \[\d+\])\.md$/;
export function noteArticleId(text) {
  const { exists, frontmatter } = getFrontMatterInfo(text);
  // Never accept a purported ID inside prose.
  if (!exists && !/^article_id:[ \t]+[^\r\n]+$/.test(text.trim())) return null;
  try { return parseYaml(exists ? frontmatter : text)?.article_id; }
  catch { return null; }
}

export function notePaths(plugin, base) {
  const paths = [], pending = [base];
  while (pending.length) {
    const folder = pending.pop();
    for (const { path } of plugin.accountFiles(folder)) {
      if (!path.startsWith(folder + '/')) continue;
      const name = path.slice(folder.length + 1);
      if (!name || name.startsWith('.') || name.includes('/') || name === '附件' || INDEX.test(name)) continue;
      const file = plugin.app.vault.getAbstractFileByPath(path);
      if (file?.children) pending.push(path);
      else if (validNotePath(path.slice(base.length + 1))) paths.push(path);
    }
  }
  return paths;
}

// Exact and suffix matches are cheap. Index arbitrary renamed notes by
// frontmatter at most once per operation, even for thousands of missing IDs.
async function buildLookup(plugin, base, strict) {
  const bySuffix = new Map(), byId = new Map();
  let i = 0;
  for (const path of notePaths(plugin, base)) {
    if (++i % 512 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (plugin.running && (plugin.checkingFiles || strict)) plugin.checkStop();
    }
    const suffix = path.match(NOTE_SUFFIX)?.[0];
    if (suffix) {
      if (!bySuffix.has(suffix)) bySuffix.set(suffix, []);
      bySuffix.get(suffix).push(path);
    }
    const file = plugin.app.vault.getAbstractFileByPath(path);
    if (!file || file.children) continue;
    let id = plugin.app.metadataCache?.getFileCache(file)?.frontmatter?.article_id;
    // A stale cache must not suppress a renamed note on a real save. Notes
    // retaining their suffix are also indexed by it without any file reads.
    if (!suffix && (strict || !id)) {
      try { id = noteArticleId(await plugin.app.vault.read(file)); }
      catch { continue; }
    }
    if (typeof id === 'string') {
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(path);
    }
  }
  return { bySuffix, byId };
}

export async function findNote(plugin, base, article, strict, lookup) {
  const { vault, metadataCache } = plugin.app;
  const filename = noteName(article);
  const expected = vault.getAbstractFileByPath(`${base}/${filename}`);
  const prior = plugin.catalog?.base === base ? plugin.catalog.resultsById?.get(article.id)?.file : null;
  const previous = prior !== filename && validNotePath(prior)
    ? vault.getAbstractFileByPath(`${base}/${prior}`) : null;
  let unreadable = false;
  const matches = async file => {
    if (!file || file.children) return false;
    // The cache is just a hint. Verify current contents before a save or repair.
    const job = plugin.catalog?.job;
    const interrupted = ['DOWNLOADING_SELECTION', 'SAVING_SINGLE'].includes(job?.status)
      && (job.status === 'SAVING_SINGLE' || plugin.catalog.pendingSelection.has(article.id));
    if (!strict && !interrupted && metadataCache?.getFileCache(file)?.frontmatter?.article_id === article.id) return true;
    try {
      const text = await vault.read(file);
      if (noteArticleId(text) !== article.id) return false;
      const pending = pendingImages(text);
      if (pending.length) (lookup.pending ??= new Map()).set(article.id, pending);
      return true;
    } catch { unreadable = true; return false; }
  };
  if (expected && await matches(expected)) return filename;
  if (previous && await matches(previous)) return prior;
  lookup.index ??= buildLookup(plugin, base, strict);
  const { bySuffix, byId } = await lookup.index;
  const suffix = filename.match(NOTE_SUFFIX)?.[0];
  const candidates = new Set([...(bySuffix.get(suffix) || []), ...(byId.get(article.id) || [])]);
  for (const path of candidates) {
    if (path !== expected?.path && path !== previous?.path && await matches(vault.getAbstractFileByPath(path))) {
      return path.slice(base.length + 1);
    }
  }
  if (strict && (expected || previous || unreadable)) {
    throw new ProbeError('FILE_CONFLICT', `文件「${expected ? filename : prior || filename}」无法核对来源，已保留原文件。`);
  }
  return null;
}

// Build a fresh snapshot in isolation. Stop or a read failure never half-applies
// a repair. The caller decides whether to persist the ledger and index.
export async function inspectNotes(plugin, catalog, progress) {
  const { base, job, resultsById } = catalog;
  const paths = notePaths(plugin, base);
  const notes = new Map(), unreadable = new Set(), names = new Set();
  const attachments = new Map();
  const exists = image => {
    if (!attachments.has(image)) attachments.set(image, plugin.hasImage(base, image));
    return attachments.get(image);
  };
  const suspicious = new Map();
  const checkHeader = async image => {
    if (suspicious.has(image)) return suspicious.get(image);
    const { vault } = plugin.app;
    const file = vault.getAbstractFileByPath(base + '/附件/' + image);
    let problem = false;
    if (file && vault.readBinary) {
      try {
        problem = file.stat?.size > 20 * 1024 * 1024 || !imageHeaderMatches(image, await vault.readBinary(file));
      } catch { problem = true; }
    }
    suspicious.set(image, problem);
    return problem;
  };
  const results = new Map(resultsById), saved = new Set();
  const total = paths.length + job.articles.length;
  let processed = 0;
  const yieldProgress = async () => {
    progress(processed, total);
    await new Promise(resolve => setTimeout(resolve, 0));
    plugin.checkStop();
  };
  const readNote = async path => {
    const file = plugin.app.vault.getAbstractFileByPath(path);
    if (!file || file.children) return {};
    try { return { file, text: await plugin.app.vault.read(file) }; }
    catch { return { file }; }
  };
  let group;
  for (const [i, path] of paths.entries()) {
    plugin.checkStop();
    if (i % LOCAL_READS === 0) {
      group = await Promise.all(paths.slice(i, i + LOCAL_READS).map(readNote));
      plugin.checkStop();
    }
    const { file, text } = group[i % LOCAL_READS];
    if (!file) continue;
    const name = path.slice(base.length + 1);
    names.add(name);
    try {
      if (file.path !== path || text === undefined) { unreadable.add(name); continue; }
      const id = noteArticleId(text);
      if (plugin.catalogArticleIds.has(id)) {
        if (!notes.has(id)) notes.set(id, []);
        const inventory = imageInventory(text, exists, name);
        const suspiciousImages = [];
        for (const image of inventory.imageFiles) {
          if (plugin.stopping) break;
          if (await checkHeader(image)) suspiciousImages.push(image);
        }
        const pending = pendingImages(text);
        notes.get(id).push({ file: name, ...inventory, emptyBody: emptyBody(text), suspiciousImages,
          ...(pending.length ? { failedImageIds: pending } : {}) });
      }
    } catch { unreadable.add(name); }
    if (++processed % 256 === 0) await yieldProgress();
  }
  const missing = new Set();
  let missingNotes = 0, duplicates = 0, renamed = 0, conflicts = 0, affected = 0, emptyNotes = 0, moved = 0;
  for (const article of job.articles) {
    const id = article.id, prior = results.get(id), matches = notes.get(id);
    const expected = noteName(article);
    if (matches) {
      const chosen = matches.find(item => item.file === expected)
        || matches.find(item => item.file === prior?.file) || matches[0];
      const { code, readError, duplicateFiles, ...retained } = prior || {};
      const record = { ...retained, ...chosen, id, status: prior?.status === 'saved' ? 'saved' : 'existing' };
      if (matches.length > 1) {
        duplicates++;
        record.duplicateFiles = matches.filter(item => item !== chosen).map(item => item.file);
        record.missingImages = [...new Set(matches.flatMap(item => item.missingImages))];
        record.imageFiles = [...new Set(matches.flatMap(item => item.imageFiles))];
        record.imagesSaved = record.imageFiles.length;
        record.suspiciousImages = [...new Set(matches.flatMap(item => item.suspiciousImages))];
        record.emptyBody = matches.some(item => item.emptyBody);
      }
      if (chosen.file !== expected) renamed++;
      if (chosen.file.includes('/')) moved++;
      if (record.emptyBody) emptyNotes++;
      if (record.missingImages.length) affected++;
      for (const image of record.missingImages) missing.add(image);
      results.set(id, record); saved.add(id);
    } else if (unreadable.has(expected) || unreadable.has(prior?.file)) {
      results.set(id, { ...prior, id, status: 'failed', code: 'FILE_CONFLICT', readError: true });
    } else if (names.has(expected) || names.has(prior?.file)) {
      conflicts++;
      results.set(id, { ...prior, id, status: 'failed', code: 'FILE_CONFLICT' });
    } else if (['saved', 'existing', 'missing'].includes(prior?.status) || prior?.file) {
      missingNotes++;
      results.set(id, { id, status: 'missing', file: prior.file });
    } else if (prior?.code === 'FILE_CONFLICT') results.delete(id);
    if (++processed % 512 === 0) await yieldProgress();
  }
  plugin.checkStop();
  const suspiciousImages = [...suspicious.values()].filter(Boolean).length;
  const audit = { emptyNotes, suspiciousImages, moved, missingNotes, missingImages: missing.size, duplicates, renamed, conflicts, unreadable: unreadable.size,
    affected, checked: paths.length, message: `检查了 ${paths.length} 份笔记，匹配 ${saved.size} 篇。缺少 ${missingNotes} 篇笔记、${missing.size} 个附件（涉及 ${affected} 篇），重复 ${duplicates} 篇，文件名变化 ${renamed} 篇，来源冲突 ${conflicts} 篇，无法读取 ${unreadable.size} 份。子目录内 ${moved} 篇，疑似空正文 ${emptyNotes} 篇，图片格式异常或不可读 ${suspiciousImages} 个。` };
  return { results, saved, audit };
}
