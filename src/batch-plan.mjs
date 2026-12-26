import { needsImages, retryableArticle } from './catalog-tools.mjs';

export const batchSizes = [5, 10, 30];
export const batchLimit = value => batchSizes.includes(value) ? value : 10;

export const canRepair = result => needsImages(result) && !result.duplicateFiles?.length && !result.readError;

// Retry cursors influence order within a scope, never eligibility.
export function retryQueue(articles, from, eligible) {
  const queue = articles.filter(eligible);
  const start = from ? queue.findIndex(item => item.id === from) : 0;
  return start > 0 ? queue.slice(start) : queue;
}

export function batchPlan({ catalog, selected, visible, mode, scope, limit }) {
  const { job, resultsById } = catalog;
  const visibleIds = visible === job.articles ? null : new Set(visible.map(item => item.id));
  const items = scope === 'all' ? job.articles : scope === 'filtered' ? visible
    : job.articles.filter(a => selected.has(a.id));
  const from = mode === 'images' ? job.retryImageFrom : mode === 'retry' ? job.retryArticleFrom : null;
  let saved = 0, hidden = 0, excluded = 0;
  const eligible = retryQueue(items, from, article => {
    if (visibleIds && !visibleIds.has(article.id)) hidden++;
    const result = resultsById.get(article.id);
    const local = ['saved', 'existing'].includes(result?.status);
    if (local) saved++;
    const ok = mode === 'images' ? canRepair(result) : mode === 'retry' ? retryableArticle(result)
      : !local && !result?.readError && !['FILE_CONFLICT', 'ARTICLE_PRIVATE'].includes(result?.code);
    if (!ok) excluded++;
    return ok;
  });
  const batch = eligible.slice(0, batchLimit(limit));
  const reread = mode === 'images' ? batch.filter(a => resultsById.get(a.id).missingImages?.length).length : 0;
  return { count: items.length, hidden, excluded, saved, reread, batch, total: eligible.length,
    remaining: eligible.length - batch.length, next: eligible[batch.length]?.id };
}

export function cooldownText(until, now = Date.now()) {
  const remaining = Math.ceil((until - now) / 1000);
  if (!(remaining > 0)) return '';
  const minutes = Math.floor(remaining / 60);
  return `微信请求已暂停 · ${minutes}:${String(remaining % 60).padStart(2, '0')} 后可手动继续。仍可检查归档、打开笔记和解析链接。`;
}
