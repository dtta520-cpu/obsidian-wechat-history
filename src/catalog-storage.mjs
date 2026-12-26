import { randomUUID } from 'node:crypto';
import { articleIdentity, fingerprint, ProbeError, publicArticleUrl } from './core.mjs';

export const selectionPath = manifest => manifest.replace(/\.json$/, '.勾选.json');
export const refreshPath = manifest => manifest.replace(/\.json$/, '.刷新中.json');
export const progressPath = manifest => manifest.replace(/\.json$/, '.进度.json');
export const useSelectionFile = job => job.articles.length >= 500;
export const useProgressFile = job => job.articles.length >= 5000 && !job.refreshBase;
export const recordPath = ({ job, manifest }) => job.refreshBase ? refreshPath(manifest) : manifest;

const overlays = new WeakMap();
const snapshotSizes = new WeakMap();
const restoredChoices = new WeakMap();
export function committedSnapshot(job, count) {
  overlays.delete(job);
  restoredChoices.delete(job);
  snapshotSizes.set(job, count);
}

// Directory identity changes when a scan commits, not on article saves.
// Legacy records have no revision. Derive a stable key from their order once.
export function directoryKey(job) {
  return job.directoryKey || fingerprint(JSON.stringify(job.articles.map(a => a.id)));
}

const legacyKeys = new WeakMap();
const selectionKey = job => overlays.get(job)?.revision || baseKey(job);
function baseKey(job) {
  if (job.revision) return job.revision;
  if (!legacyKeys.has(job.articles)) {
    legacyKeys.set(job.articles, [job.updatedAt || job.startedAt || 'legacy', directoryKey(job)].join(':'));
  }
  return legacyKeys.get(job.articles);
}

export function selectionAnchor(job) {
  return fingerprint(JSON.stringify([selectionKey(job), restoredChoices.get(job), job.selection?.ids || [], job.pendingSelectionIds || []]));
}
export function stagedChoice(job, draft) {
  return draft?.refreshEdited && draft.account?.biz === job.account.biz && draft.refreshBase === directoryKey(job)
    && draft.refreshAnchor === selectionAnchor(job) ? draft : job;
}

export function selectionRecord(job, selected, pending) {
  const data = { type: 'wechat-selection-v1', biz: job.account.biz, revision: selectionKey(job), token: randomUUID(),
    count: job.articles.length, pending: [...pending] };
  if (job.refreshBase && job.refreshEdited) data.refreshEdited = true;
  if (selected.size > job.articles.length / 2) {
    data.except = selected.size === job.articles.length ? [] : job.articles.filter(article => !selected.has(article.id)).map(article => article.id);
  } else data.ids = [...selected];
  // A click can land on a freshly appended page before the next checkpoint.
  // Remember the tail of a dense selection even when it is stored by exclusion.
  const savedCount = snapshotSizes.get(job);
  if (savedCount != null && savedCount < data.count) {
    data.savedCount = savedCount;
    if (data.except) data.tail = job.articles.slice(savedCount).filter(a => selected.has(a.id)).map(a => a.id);
  }
  return data;
}

export function restoreSelection(job, data) {
  if (!data || data.type !== 'wechat-selection-v1' || data.biz !== job.account.biz
    || data.revision !== selectionKey(job) || (data.count !== job.articles.length && data.savedCount !== job.articles.length)) return;
  const valid = list => Array.isArray(list) && list.every(id => typeof id === 'string');
  if (!valid(data.pending) || (data.ids === undefined) === (data.except === undefined)
    || !valid(data.ids ?? data.except)) {
    throw new ProbeError('INVALID_RECORD', '勾选记录无法读取，请检查该文件。');
  }
  const tail = data.savedCount === job.articles.length && data.count > data.savedCount;
  const members = new Set(job.articles.map(article => article.id));
  if ((data.tail && !valid(data.tail)) || (!tail && !(data.ids ?? data.except).every(id => members.has(id)))) {
    throw new ProbeError('INVALID_RECORD', '勾选记录与当前目录不符。');
  }
  const except = data.ids ? null : new Set(data.except);
  const ids = data.ids || job.articles.filter(a => !except.has(a.id)).map(a => a.id);
  restoredChoices.set(job, data.token);
  job.selection = { ids };
  if (job.refreshBase && data.refreshEdited) job.refreshEdited = true;
  job.pendingSelectionIds = tail ? [...data.pending, ...(data.tail || [])] : data.pending;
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
// Keep the immutable directory in its original file. Only statuses touched
// since the last snapshot, compact selections and small task fields travel
// with a save. A new base revision retires the overlay in one operation.
const fields = ['status', 'error', 'retryArticleFrom', 'retryImageFrom', 'interruptedId',
  'unavailableCount', 'indexPending'];
const PROGRESS = 'wechat-progress-v1';
const SINGLE_PROGRESS = 'wechat-single-progress-v1';
const supported = (job, data) => data?.type === PROGRESS ||
  (job.scope?.type === 'single' && data?.type === SINGLE_PROGRESS && Array.isArray(data.articles));

// Older single ledgers have no revision and derive their key from their
// original article order. Keep that identity until the next full checkpoint.
export function mergeSingles(job, additions) {
  if (!additions.size) return;
  const base = baseKey(job);
  const articles = job.articles.filter(a => !additions.has(a.id));
  for (const article of additions.values()) articles.push(article);
  articles.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
  legacyKeys.set(articles, base);
  job.articles = articles;
}

function singleEntries(job, data) {
  const articles = new Map();
  if (data.type !== SINGLE_PROGRESS) return articles;
  for (const row of data.articles) {
    const { id, title, publishedAt } = row || {};
    const url = publicArticleUrl(row?.url);
    const canonical = articleIdentity(url);
    if (typeof id !== 'string' || typeof title !== 'string' || articles.has(id)
      || (publishedAt != null && (typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))))
      || (canonical !== url && canonical !== id)
      || (id !== url && !id.startsWith(job.account.biz + ':'))
      || (id === url && canonical !== url)) {
      throw new ProbeError('INVALID_RECORD', '单篇增量记录的文章标识与目录不符。');
    }
    articles.set(id, { id, url, title, publishedAt });
  }
  return articles;
}

export function validProgress(job, data, count = job.articles.length) {
  return supported(job, data) && data.biz === job.account.biz && typeof data.base === 'string'
    && typeof data.revision === 'string' && Array.isArray(data.results) && data.fields
    && data.choice?.revision === data.revision && data.choice?.biz === job.account.biz
    && data.choice?.count === count && data.choice?.type === 'wechat-selection-v1';
}

export function restoreProgress(job, data) {
  if (!data || (supported(job, data) && data.biz === job.account.biz && data.base !== baseKey(job))) return;
  const articles = supported(job, data) ? singleEntries(job, data) : new Map();
  mergeSingles(job, articles);
  if (!validProgress(job, data) || data.base !== baseKey(job)
    || data.results.some(r => typeof r?.id !== 'string')
    || (data.emptyCheck && (!Array.isArray(data.emptyCheck.ids) || data.emptyCheck.ids.length))) {
    throw new ProbeError('INVALID_RECORD', '归档进度与目录不符，请核对记录文件。');
  }
  const changes = new Map(data.results.map(item => [item.id, item]));
  const results = new Map(job.results.map(item => [item.id, item]));
  for (const [id, result] of changes) results.set(id, result);
  if (data.fields.interruptedId) results.delete(data.fields.interruptedId);
  job.results = [...results.values()];
  for (const key of fields) {
    if (data.fields[key] === undefined) delete job[key];
    else job[key] = data.fields[key];
  }
  if (data.emptyCheck) {
    job.pendingNewIds ??= job.lastIncrement?.ids ?? [];
    job.lastIncrement = data.emptyCheck;
  }
  overlays.set(job, { revision: data.revision, changes, articles, count: job.articles.length });
  restoreSelection(job, data.choice);
}

export function prepareProgress(catalog, selected, changedIds) {
  const { job, pendingSelection, resultsById } = catalog;
  const prior = overlays.get(job);
  const changes = new Map(prior?.changes);
  const articles = new Map(prior?.articles);
  for (const [id, article] of catalog.additions || []) articles.set(id, article);
  for (const id of changedIds) {
    if (resultsById.has(id)) changes.set(id, resultsById.get(id));
  }
  const revision = randomUUID();
  const record = { type: PROGRESS, biz: job.account.biz, base: baseKey(job), revision,
    choice: { ...selectionRecord(job, selected, pendingSelection), revision },
    results: [...changes.values()], fields: Object.fromEntries(fields.map(k => [k, job[k]])) };
  if (articles.size) {
    record.type = SINGLE_PROGRESS;
    record.articles = [...articles.values()];
  }
  if (job.lastIncrement?.ids.length === 0) record.emptyCheck = job.lastIncrement;
  const canReplace = current => {
    if (!current) return !prior;
    if (!supported(job, current) || current.biz !== record.biz || typeof current.base !== 'string') return false;
    if (current.base !== record.base) return !prior && typeof current.revision === 'string' && Array.isArray(current.results);
    return validProgress(job, current, prior?.count) && current.revision === prior?.revision;
  };
  return { record, canReplace, commit: () => overlays.set(job, { revision, changes, articles, count: record.choice.count }) };
}
