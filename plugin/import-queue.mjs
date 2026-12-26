import { randomUUID } from 'node:crypto';
import { normalizePath, Notice } from 'obsidian';
import { fingerprint, ProbeError } from '../src/core.mjs';
import { importLink } from '../src/link-import.mjs';

// Keep small pre-0.9 queues readable. Large imports have one immutable file
// beside data.json. Advancing the cursor never copies its URLs into settings.
const trusted = new WeakSet();
const loaded = new WeakMap();
const format = 'wechat-import-v1';
export const queueChanged = () => new ProbeError('QUEUE_CHANGED', '待导入列表已在其他位置更新，请重新载入插件后核对。');
const invalid = () => new ProbeError('INVALID_QUEUE',
  '待导入列表缺失、已变化或损坏。请核对插件目录中的队列文件，或清除列表后重新导入。');
function trust(queue) {
  trusted.add(queue);
  return Object.freeze(queue);
}
export const queueCount = queue => queue?.urls?.length ?? (queue ? queue.count - queue.offset : 0);
export const largeQueue = urls => urls.length >= 500 || Buffer.byteLength(JSON.stringify(urls)) > 32768;
export function cleanImportQueue(queue) {
  if (trusted.has(queue)) return queue;
  if (!queue || typeof queue.root !== 'string') return;
  const { root, file, hash, count, offset } = queue;
  if (typeof file === 'string' && /^[a-f0-9]{32}$/.test(file) && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)
    && Number.isSafeInteger(count) && Number.isSafeInteger(offset) && offset >= 0 && offset < count) {
    return trust({ root, file, hash, count, offset });
  }
  if (!Array.isArray(queue.urls)) return;
  const urls = [];
  for (const link of queue.urls) {
    try { urls.push(importLink(link).url); } catch {}
  }
  if (urls.length) return trust({ root, urls: Object.freeze(urls) });
}

function pathFor(plugin, queue) {
  const dir = plugin.manifest.dir || plugin.app.vault.configDir + '/plugins/' + plugin.manifest.id;
  return normalizePath(dir + '/import-' + queue.file + '.json');
}

async function readQueue(plugin, queue, preview) {
  if (queue.urls) return queue.urls;
  try {
    const text = await plugin.app.vault.adapter.read(pathFor(plugin, queue));
    if (fingerprint(text) !== queue.hash) throw invalid();
    if (!preview && loaded.has(queue)) return loaded.get(queue);
    const data = JSON.parse(text);
    if (data.type !== format || data.root !== queue.root || !Array.isArray(data.urls)
      || data.urls.length !== queue.count) throw invalid();
    return data.urls.slice(queue.offset);
  } catch { throw invalid(); }
}

// Parse a resumed list once, in cancellable chunks. The same allow-list
// protects links retained from an older queue when another list is imported.
export async function queueUrls(plugin, queue, preview = false) {
  const source = await readQueue(plugin, queue, preview);
  if (!preview && (queue.urls || loaded.has(queue))) return source;
  const urls = [], rows = [], seen = new Set();
  let last = Date.now();
  for (const [i, link] of source.entries()) {
    if (i && i % 512 === 0 && Date.now() - last >= 12) {
      await new Promise(resolve => setTimeout(resolve, 0));
      last = Date.now();
      plugin.checkStop();
    }
    let row;
    try { row = importLink(link); } catch { throw invalid(); }
    urls.push(row.url);
    if (preview && !seen.has(row.id)) {
      seen.add(row.id);
      rows.push(row);
    }
  }
  loaded.set(queue, Object.freeze(urls));
  return preview ? { rows, duplicates: urls.length - rows.length, invalid: 0 } : urls;
}

async function removeOwned(plugin, queue) {
  if (!queue?.file) return;
  const { adapter } = plugin.app.vault;
  const path = pathFor(plugin, queue);
  try {
    if (!await adapter.exists(path)) return;
    const text = await adapter.read(path);
    if (fingerprint(text) !== queue.hash || JSON.parse(text).type !== format) throw invalid();
    await adapter.remove(path);
  } catch { new Notice('原队列文件已变化或不能移除，已保留该文件。'); }
}

async function nextQueue(plugin, prior, root, urls, migrate) {
  if (!urls.length) return;
  // A changed selection or a different list can require a new snapshot.
  // Never overwrite the old file until its replacement is durable.
  if (prior && !migrate && prior.root === root) {
    const previous = prior.urls || loaded.get(prior) || await queueUrls(plugin, prior);
    const advance = previous.length - urls.length;
    if (advance >= 0 && urls.every((url, i) => url === previous[i + advance])) {
      if (!advance) return prior;
      if (prior.file) return trust({ ...prior, offset: prior.offset + advance });
    }
  }
  if (!largeQueue(urls)) return trust({ root, urls: Object.freeze(urls) });
  const text = JSON.stringify({ type: format, root, urls });
  const queue = trust({ root, file: randomUUID().replaceAll('-', ''), hash: fingerprint(text), count: urls.length, offset: 0 });
  const { adapter } = plugin.app.vault;
  const path = pathFor(plugin, queue);
  if (await adapter.exists(path)) throw invalid();
  await adapter.write(path, text);
  if (fingerprint(await adapter.read(path)) !== queue.hash) throw invalid();
  return queue;
}

export async function saveQueue(plugin, root, urls, migrate = false) {
  const prior = plugin.settings.importQueue;
  await plugin.settingsWrites.catch(() => {});
  const stored = await plugin.loadData();
  if (prior !== plugin.settings.importQueue || JSON.stringify(stored?.importQueue) !== plugin.queueVersion) throw queueChanged();
  const next = await nextQueue(plugin, prior, root, urls, migrate);
  if (next === prior) return;
  if (next?.file) loaded.set(next, Object.freeze(urls));
  if (next) plugin.settings.importQueue = next;
  else delete plugin.settings.importQueue;
  try { await plugin.saveSettings(); }
  catch (error) {
    if (prior) plugin.settings.importQueue = prior;
    else delete plugin.settings.importQueue;
    if (next?.file && next.file !== prior?.file) {
      // If saveData failed after committing, the new file is still needed.
      const latest = await plugin.loadData().catch(() => null);
      if (latest && latest.importQueue?.file !== next.file) await removeOwned(plugin, next);
    }
    throw error;
  }
  if (prior?.file && prior.file !== next?.file) await removeOwned(plugin, prior);
}
