import { normalizePath } from 'obsidian';
import { ProbeError } from '../src/core.mjs';
import { safeName } from '../src/article-format.mjs';

export async function singleTask(plugin, root, account, cache = new Map()) {
  const base = normalizePath(`${root}/${safeName(account.nickname)}`);
  const mismatch = () => new ProbeError('ACCOUNT_MISMATCH', '保存目录属于另一个同名公众号，请更换目录。');
  if (cache.has(base)) {
    const task = cache.get(base);
    if (account.biz !== task.job.account.biz) throw mismatch();
    return task;
  }
  await plugin.ensureFolder(base);
  await plugin.checkpointWrites.catch(() => {});
  const manifest = `${base}/单篇归档记录.json`;
  for (const file of plugin.accountFiles(base)) {
    if (file.path === manifest || !/\/(?:归档记录|合集-\d+-归档记录)\.json$/.test(file.path)) continue;
    const record = await plugin.readJob(file.path);
    if (record?.account?.biz && record.account.biz !== account.biz) throw mismatch();
  }
  const prior = await plugin.readJob(manifest);
  if (prior?.account?.biz && prior.account.biz !== account.biz) throw mismatch();
  if (prior && (prior.scope?.type !== 'single' || !prior.account?.biz || !Array.isArray(prior.articles) || !Array.isArray(prior.results))) {
    throw new ProbeError('INVALID_RECORD', '单篇归档记录格式异常，请检查该文件后重试。');
  }
  const job = prior || { version: 1, account, scope: { type: 'single' }, articles: [], results: [], pages: [],
    startedAt: new Date().toISOString(), endpointExhausted: false, fullHistoryVerified: false, credentialsPersisted: false };
  const task = { job, base, manifest, root, lookup: {} };
  cache.set(base, task);
  return task;
}

export function includeArticle(job, article) {
  job.articles = job.articles.filter(item => item.id !== article.id);
  job.articles.push(article);
  job.articles.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
  job.status = 'SAVING_SINGLE'; delete job.error;
}

export function recordSingle(plugin, { job, base }, result) {
  const { id } = result;
  const previous = job.results.find(item => item.id === id && ['saved', 'existing'].includes(item.status));
  job.results = job.results.filter(item => item.id !== id);
  job.results.push(result.status === 'existing' && previous ? { ...previous, file: result.file } : result);
  job.status = 'SINGLE_ARTICLE_SAVED';
  plugin.lastSingleFile = `${base}/${result.file}`;
  const active = plugin.catalog;
  if (active?.base !== base || !plugin.catalogArticleIds.has(id)) return;
  plugin.savedIds.add(id); plugin.selected.delete(id);
  active.audit = null;
  if (result.status === 'saved' || !['saved', 'existing'].includes(active.resultsById.get(id)?.status)) {
    active.resultsById.set(id, job.results.at(-1));
    active.version++;
    if (active.job.pendingNewIds) active.job.pendingNewIds = active.job.pendingNewIds.filter(item => item !== id);
  }
}
