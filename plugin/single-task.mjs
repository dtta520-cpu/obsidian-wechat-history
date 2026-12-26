import { normalizePath } from 'obsidian';
import { ProbeError } from '../src/core.mjs';
import { safeName } from '../src/article-format.mjs';
import { trackRecords } from './record-guard.mjs';
import { mergeSingles, useProgressFile } from '../src/catalog-storage.mjs';
import { resultMap, searchTerms } from '../src/catalog-tools.mjs';

export async function singleTask(plugin, root, account, cache = new Map(), verified) {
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
  if (plugin.catalog?.manifest === manifest) await plugin.verifyTask(plugin.catalog);
  const records = new Map();
  let prior;
  if (verified?.manifest === manifest) {
    await plugin.verifyTask(verified);
    prior = verified.job;
  } else prior = await plugin.readJob(manifest, records);
  if (prior?.account?.biz && prior.account.biz !== account.biz) throw mismatch();
  if (prior && (prior.scope?.type !== 'single' || !prior.account?.biz || !Array.isArray(prior.articles) || !Array.isArray(prior.results))) {
    throw new ProbeError('INVALID_RECORD', '单篇归档记录格式异常，请检查该文件后重试。');
  }
  const job = prior || { version: 1, account, scope: { type: 'single' }, articles: [], results: [], pages: [],
    startedAt: new Date().toISOString(), endpointExhausted: false, fullHistoryVerified: false, credentialsPersisted: false };
  if (!prior) trackRecords(job, records);
  const task = { job, base, manifest, root, lookup: {}, incremental: useProgressFile(job),
    selected: new Set(job.selection?.ids), pendingSelection: new Set(job.pendingSelectionIds),
    additions: new Map(), resultsById: resultMap(job), changed: new Set() };
  cache.set(base, task);
  return task;
}

export function includeArticle(task, article) {
  task.additions.set(article.id, article);
  task.job.status = 'SAVING_SINGLE';
  delete task.job.error;
}

export function singleFailure(task, article, error) {
  task.changed.add(article.id);
  task.resultsById.set(article.id, { id: article.id, code: error.code || 'LOCAL_ERROR',
    status: error.code === 'ARTICLE_PRIVATE' ? 'unavailable' : 'failed' });
}

export function recordSingle(plugin, task, result) {
  const { job, base, resultsById } = task;
  const { id } = result;
  const previous = resultsById.get(id);
  const reuse = result.status === 'existing' && ['saved', 'existing'].includes(previous?.status);
  resultsById.set(id, reuse ? { ...previous, file: result.file } : result);
  task.changed.add(id);
  task.selected.delete(id);
  task.pendingSelection.delete(id);
  if (job.interruptedId === id) delete job.interruptedId;
  job.status = 'SINGLE_ARTICLE_SAVED';
  plugin.lastSingleFile = base + '/' + result.file;
  const active = plugin.catalog;
  if (active?.base !== base || !plugin.catalogArticleIds.has(id)) return;
  plugin.savedIds.add(id); plugin.selected.delete(id);
  active.audit = null;
  if (result.status === 'saved' || !['saved', 'existing'].includes(active.resultsById.get(id)?.status)) {
    active.resultsById.set(id, resultsById.get(id));
    active.version++;
    if (active.job.pendingNewIds) active.job.pendingNewIds = active.job.pendingNewIds.filter(item => item !== id);
  }
}

// Batch metadata and result changes together, once per account. A direct
// single save also checkpoints the new ID before creating the Markdown file.
export async function persistSingles(plugin, task, pending = false) {
  const { job, manifest, additions, resultsById, changed, selected, pendingSelection } = task;
  if (!task.merged) {
    mergeSingles(job, additions);
    task.merged = true;
  }
  job.results = [...resultsById.values()];
  job.selection = { ids: [...selected] };
  if (pendingSelection.size) job.pendingSelectionIds = [...pendingSelection];
  else delete job.pendingSelectionIds;
  if (task.incremental) {
    job.indexPending = true;
    await plugin.saveProgress(task, changed);
  } else await plugin.checkpoint(task);
  if (pending) return;
  if (!job.indexPending) await plugin.writeIndex(task);
  const current = plugin.catalog;
  if (current?.manifest !== manifest) return;
  job.source = plugin.settings.articleUrl;
  // Only a task loaded from this same snapshot can reuse the panel's
  // verified notes. Preserve its selections and never rescan 100k notes.
  for (const [id, article] of additions) {
    searchTerms(article);
    plugin.catalogArticleIds.add(id);
    const result = resultsById.get(id);
    if (result) current.resultsById.set(id, result);
    if (['saved', 'existing'].includes(result?.status)) {
      plugin.savedIds.add(id);
      plugin.selected.delete(id);
    } else plugin.savedIds.delete(id);
  }
  job.results = [...current.resultsById.values()];
  current.job = job;
  current.pendingSelection = pendingSelection;
  if (!job.indexPending) current.indexWarning = task.indexWarning;
  current.audit = null;
  current.version++;
}
