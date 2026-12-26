import { fingerprint, ProbeError } from '../src/core.mjs';

// Keep the versions actually read, not the mutated job that is about to be
// saved. A scan, its draft and its eventual replacement share this map.
const versions = new WeakMap();
export function recordsOf(job) {
  if (!versions.has(job)) versions.set(job, new Map());
  return versions.get(job);
}
export function trackRecords(job, records) {
  versions.set(job, records);
}

export const recordChanged = () => new ProbeError('RECORD_CHANGED',
  '本地归档记录或索引已变化，已停止写入。请等待同步完成后重新载入本地任务，再核对操作范围。');

function version(file, text) {
  const { mtime, size } = file.stat || {};
  return { digest: fingerprint(text), mtime, size };
}

export async function readRecord(vault, path, records) {
  const file = vault.getAbstractFileByPath(path);
  if (!file) { records.set(path, null); return null; }
  try {
    const text = await vault.read(file);
    records.set(path, version(file, text));
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Invalid archive record');
    return data;
  } catch {
    throw new ProbeError('INVALID_RECORD', '已有归档记录无法读取，请检查该文件后重试。');
  }
}

// Check the whole family, including files that did not exist at load time.
// Only a selection click can use the stat shortcut for the large base.
// Destructive merges and network batches always compare the actual bytes.
export async function assertCurrent(vault, job, { target, fastBase } = {}) {
  for (const [path, expected] of recordsOf(job)) {
    if (path === target) continue; // compared inside Vault.process
    const file = vault.getAbstractFileByPath(path);
    if (!file && expected === null) continue;
    if (!file || file.children || !expected) throw recordChanged();
    if (path === fastBase && Number.isFinite(expected.mtime) && Number.isFinite(expected.size)
      && file.stat?.mtime === expected.mtime && file.stat.size === expected.size) continue;
    if (fingerprint(await vault.read(file)) !== expected.digest || file.path !== path) throw recordChanged();
  }
}

export async function writeRecord(vault, job, path, text, { accept, fastBase } = {}) {
  const records = recordsOf(job);
  await assertCurrent(vault, job, { target: path, fastBase });
  const expected = records.get(path);
  const file = vault.getAbstractFileByPath(path);
  if (file) {
    if (!expected || file.children) throw recordChanged();
    await vault.process(file, before => {
      if (file.path !== path || fingerprint(before) !== expected.digest) throw recordChanged();
      if (accept && !accept(JSON.parse(before))) throw recordChanged();
      return text;
    });
  } else {
    if (expected || (accept && !accept(null))) throw recordChanged();
    await vault.create(path, text);
  }
  records.set(path, version(vault.getAbstractFileByPath(path) || {}, text));
}
