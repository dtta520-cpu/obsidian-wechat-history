import { fingerprint, ProbeError } from './core.mjs';

export const selectionPath = manifest => manifest.replace(/\.json$/, '.勾选.json');
export const refreshPath = manifest => manifest.replace(/\.json$/, '.刷新中.json');
export const useSelectionFile = job => job.articles.length >= 500 && !job.refreshBase;

// Directory identity changes when a scan commits, not on article saves.
// Legacy records have no revision. Derive a stable key from their order once.
export function directoryKey(job) {
  return job.directoryKey || fingerprint(JSON.stringify(job.articles.map(a => a.id)));
}

const legacyKeys = new WeakMap();
function selectionKey(job) {
  if (job.revision) return job.revision;
  if (!legacyKeys.has(job.articles)) {
    legacyKeys.set(job.articles, [job.updatedAt || job.startedAt || 'legacy', directoryKey(job)].join(':'));
  }
  return legacyKeys.get(job.articles);
}

export function selectionRecord(job, selected, pending) {
  const data = { type: 'wechat-selection-v1', biz: job.account.biz, revision: selectionKey(job),
    count: job.articles.length, pending: [...pending] };
  if (selected.size > job.articles.length / 2) {
    data.except = selected.size === job.articles.length ? [] : job.articles.filter(article => !selected.has(article.id)).map(article => article.id);
  } else data.ids = [...selected];
  return data;
}

export function restoreSelection(job, data) {
  if (!data || data.type !== 'wechat-selection-v1' || data.biz !== job.account.biz
    || data.revision !== selectionKey(job) || data.count !== job.articles.length) return;
  const valid = list => Array.isArray(list) && list.every(id => typeof id === 'string');
  if (!valid(data.pending) || (data.ids === undefined) === (data.except === undefined)
    || !valid(data.ids ?? data.except)) {
    throw new ProbeError('INVALID_RECORD', '勾选记录无法读取，请检查该文件。');
  }
  const members = new Set(job.articles.map(article => article.id));
  if (!(data.ids ?? data.except).every(id => members.has(id))) {
    throw new ProbeError('INVALID_RECORD', '勾选记录与当前目录不符。');
  }
  const except = data.ids ? null : new Set(data.except);
  const ids = data.ids || job.articles.filter(a => !except.has(a.id)).map(a => a.id);
  job.selection = { ids };
  job.pendingSelectionIds = data.pending;
}

export function resumePoint(job) {
  if (!job || job.endpointExhausted || !Array.isArray(job.articles) || !job.articles.length
    || !Array.isArray(job.pages) || !job.pages.length) return null;
  const nextOffset = job.pages.at(-1)?.nextOffset;
  const cursor = { articles: job.articles, pages: job.pages, nextOffset };
  if (job.scope?.type === 'album') {
    if (!/^\d+:\d+$/.test(nextOffset)) return null;
    return { ...cursor, firstId: job.articles[0].id, expectedTotal: job.scope.reportedTotal ?? null };
  }
  return Number.isInteger(nextOffset) && nextOffset > 0 ? cursor : null;
}
