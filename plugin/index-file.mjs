import { randomUUID } from 'node:crypto';
import { archiveIndex, generatedIndex } from '../src/archive-index.mjs';
import { fingerprint, ProbeError } from '../src/core.mjs';

const START = '<!-- wechat-history-archive:start ';
const END = '<!-- wechat-history-archive:end -->';
const signature = text => fingerprint(text.replace(/\r\n/g, '\n'));
const conflict = () => new ProbeError('FILE_CONFLICT',
  '索引包含其他内容或自动区域已被修改。已保留原文件，请先另存批注并移开有冲突的索引，再更新索引。');

// A heading alone is never proof of ownership. Recognise an old index only
// by reproducing it from its own on-disk snapshot *before* that snapshot changes.
const legacy = new WeakMap();

// A large task can compact the ledger several times before the user requests
// an index update. Keep only the verified prefix length and digest, never
// the user's annotations or an extra copy of a multi-megabyte index.
export function pendingLegacyProof(job) {
  return job.indexPending && !job.refreshBase ? legacy.get(job) || undefined : undefined;
}

function verifiedPrefix(text, proof) {
  if (!Number.isSafeInteger(proof?.chars) || proof.chars <= 0 || proof.chars > text.length) return;
  const prefix = text.slice(0, proof.chars);
  if (prefix.endsWith('\n') && generatedIndex(prefix) && fingerprint(prefix) === proof.hash) return prefix;
}

export async function rememberLegacy(plugin, catalog) {
  const { job, manifest } = catalog;
  if (job.refreshBase || legacy.has(job)) return;
  legacy.set(job, null);
  const { vault } = plugin.app;
  const file = vault.getAbstractFileByPath(plugin.indexPath(catalog));
  const record = vault.getAbstractFileByPath(manifest);
  if (!file || !record || file.children) return;
  try {
    const before = await vault.read(file);
    if (before.includes(START) || !generatedIndex(before)) return;
    const prior = JSON.parse(await vault.read(record));
    if (prior.account?.biz !== job.account.biz) return;
    if (prior.indexPending && verifiedPrefix(before, prior.legacyIndexProof)) {
      const { chars, hash } = prior.legacyIndexProof;
      legacy.set(job, { chars, hash });
      return;
    }
    const rendered = archiveIndex(prior);
    const original = before.startsWith(rendered) ? rendered : rendered.replace(/\n/g, '\r\n');
    if (before.startsWith(original)) legacy.set(job, { chars: original.length, hash: fingerprint(original) });
  } catch { /* Unknown files remain protected. */ }
}

function merge(before, body, old) {
  const block = START + signature(body) + ' -->\n' + body + END;
  if (before === null) return block + '\n\n## 我的批注\n\n';
  const start = before.indexOf(START), end = before.indexOf(END);
  if (start === -1 && end === -1) {
    const previous = verifiedPrefix(before, old) || (before.startsWith(body) ? body : null);
    if (!previous) throw conflict();
    return block + '\n' + before.slice(previous.length) + (before.length === previous.length ? '\n## 我的批注\n\n' : '');
  }
  if (start < 0 || end < start || start !== before.lastIndexOf(START) || end !== before.lastIndexOf(END)) throw conflict();
  const marker = before.slice(start + START.length, end).match(/^([a-f0-9]{64}) -->\r?\n/);
  if (!marker) throw conflict();
  const content = before.slice(start + START.length + marker[0].length, end);
  if (signature(content) !== marker[1]) throw conflict();
  if (signature(body) === marker[1]) return before;
  return before.slice(0, start) + block + before.slice(end + END.length);
}

export async function planIndex(plugin, catalog, manual = false) {
  const { vault } = plugin.app;
  const path = plugin.indexPath(catalog);
  const file = vault.getAbstractFileByPath(path);
  if (file?.children) throw conflict();
  const before = file ? await vault.read(file) : null;
  if (before && !before.includes(START)) await rememberLegacy(plugin, catalog);
  const body = archiveIndex(catalog.job).replaceAll('<!-- wechat-history-archive:', '&lt;!-- wechat-history-archive:');
  const text = merge(before, body, legacy.get(catalog.job));
  return { path, before, text, backup: before !== null && before !== text && (manual || !before.includes(START)) };
}

export async function commitIndex(vault, plan, verify) {
  const { path, before, text, backup } = plan;
  await verify();
  if (text === before) return;
  if (before === null) return vault.create(path, text);
  const file = vault.getAbstractFileByPath(path);
  if (!file || file.children) throw conflict();
  if (backup) {
    await vault.create(path + '.' + Date.now() + '-' + randomUUID().slice(0, 8) + '.bak', before);
    await verify();
  }
  await vault.process(file, latest => {
    if (latest !== before || file.path !== path) throw conflict();
    return text;
  });
}
