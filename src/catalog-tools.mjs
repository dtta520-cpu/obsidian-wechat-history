import { articleIdentity, ProbeError, publicArticleUrl } from './core.mjs';
import { catalogSource } from './album.mjs';

export const localDate = value => {
  const date = new Date((value ? Date.parse(value) : NaN) + 8 * 3600000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '未知';
};

export const statusLabels = {
  all: '全部状态', pending: '待归档', saved: '已归档', failed: '保存失败', unavailable: '访问受限',
  images: '待补图', localImages: '含本地图片', recent: '本次新增', selected: '已勾选', missing: '笔记缺失',
  duplicate: '重复笔记', empty: '疑似空正文', suspicious: '图片异常', problem: '完整性异常',
};

export const integrityIssue = result => Boolean(result?.status === 'missing' || result?.duplicateFiles?.length
  || result?.missingImages?.length || result?.emptyBody || result?.suspiciousImages?.length || result?.code === 'FILE_CONFLICT' || result?.readError);

function matchesStatus(id, filter, results, recent, selected) {
  if (filter === 'all') return true;
  if (filter === 'selected') return selected?.has(id);
  if (filter === 'recent') return recent?.has(id);
  const item = results?.get(id);
  switch (filter) {
    case 'saved': return ['saved', 'existing'].includes(item?.status);
    case 'failed': return item?.status === 'failed' && item.code !== 'ARTICLE_PRIVATE';
    case 'unavailable': return item?.code === 'ARTICLE_PRIVATE';
    case 'images': return needsImages(item);
    case 'localImages': return ['saved', 'existing'].includes(item?.status) && (item.imageFiles?.length ?? item.imagesSaved) > 0;
    case 'missing': return item?.status === 'missing';
    case 'duplicate': return item?.duplicateFiles?.length;
    case 'empty': return item?.emptyBody;
    case 'suspicious': return item?.suspiciousImages?.length;
    case 'problem': return integrityIssue(item);
    default: return !item || item.status === 'missing';
  }
}

// A shared weak cache avoids repeated date parsing in search, and naturally
// releases old task data when switching accounts or refreshing a directory.
const terms = new WeakMap();
const byDirectory = new WeakMap();
export function searchTerms(article) {
  let entry = terms.get(article);
  if (!entry) {
    entry = { title: article.title.toLowerCase(), day: localDate(article.publishedAt) };
    terms.set(article, entry);
  }
  return entry;
}

export function filterArticles(articles, { query = '', from = '', to = '', newIds = null, status = 'all',
  results, recent, selected }) {
  const text = query.trim().toLowerCase();
  if (!text && !from && !to && !newIds && status === 'all') return articles;
  const dates = Boolean(from || to);
  // Catalog arrays are appended to during pagination and replaced on merge.
  // Keep the hot search loop on a dense array instead of 50k WeakMap lookups
  // per keystroke. No derived data is serialized to the vault.
  let rows;
  if (text || dates) {
    rows = byDirectory.get(articles);
    if (!rows) { rows = []; byDirectory.set(articles, rows); }
    for (let i = rows.length; i < articles.length; i++) rows.push(searchTerms(articles[i]));
  }
  return articles.filter((article, i) => {
    if (newIds && !newIds.has(article.id)) return false;
    if (status !== 'all' && !matchesStatus(article.id, status, results, recent, selected)) return false;
    if (!text && !dates) return true;
    const entry = rows[i];
    if (text && !entry.title.includes(text)) return false;
    return !dates || (entry.day !== '未知' && (!from || entry.day >= from) && (!to || entry.day <= to));
  });
}

export function canCheckUpdates(job) {
  return Boolean(job?.endpointExhausted && job.articles.length && job.seedArticleFound !== false
    && (!job.scope || job.scope.type === 'history'));
}

// Only merge after reaching an entirely known page or the real end of the list.
// Never splice a partial page into the cursor history of the previous full scan.
export async function recentArticles(job, read, progress) {
  const known = new Set(job.articles.map(article => article.id));
  const uncertain = () => new ProbeError('INCREMENTAL_UNCERTAIN', '新增检查未能核实所有条目，请用完整刷新核对。');
  const history = await read(state => {
    progress(state.pages.length, state.total ?? state.articles.length);
    const page = state.evidence;
    if (state.unresolved) throw uncertain();
    if (!page?.articleCount || page.added !== page.articleCount) return;
    const entries = state.pageArticles || state.articles.slice(-page.articleCount);
    if (entries.every(article => known.has(article.id))) return { stopAtKnownPage: true };
  });
  if (history.unresolved || (!history.endpointEnd && history.endReason !== 'known_page')) throw uncertain();
  const added = history.articles.filter(article => !known.has(article.id));
  return {
    ...job, articles: added.length ? [...added, ...job.articles] : job.articles,
    pendingNewIds: [...new Set([...(job.pendingNewIds ?? job.lastIncrement?.ids ?? []), ...added.map(a => a.id)])],
    lastIncrement: { at: new Date().toISOString(), ids: added.map(article => article.id),
      pages: history.pages.length, endReason: history.endReason },
  };
}

export function retryableArticle(result) {
  return result?.status === 'failed' && !['FILE_CONFLICT', 'ARTICLE_PRIVATE', 'CANCELLED'].includes(result.code);
}

export function needsImages(result) {
  if (!['saved', 'existing'].includes(result?.status)) return false;
  if (result.missingImages?.length) return true;
  if (Array.isArray(result.failedImageIds)) return result.failedImageIds.length > 0;
  // Older manifests only stored image error codes.
  return result.warnings?.some(code => /^IMAGE_/.test(code)
    && !['IMAGE_REMOTE_ONLY', 'IMAGE_HOST_NOT_ALLOWED', 'IMAGE_URL_INVALID'].includes(code)) || false;
}

export function resultMap(job) {
  const results = new Map(job.results.map(item => [item.id, item]));
  // An interrupted request is retryable even before it has a completed result.
  if (job.interruptedId && !results.has(job.interruptedId)) {
    results.set(job.interruptedId, { id: job.interruptedId, status: 'failed', code: 'NETWORK_ERROR' });
  }
  return results;
}

export function catalogStats(articles, results) {
  const files = new Set();
  const stats = { saved: 0, pending: 0, failed: 0, unavailable: 0, retryable: 0, imageNotes: 0, images: 0 };
  for (const article of articles) {
    const result = results.get(article.id);
    if (['saved', 'existing'].includes(result?.status)) {
      stats.saved++;
      if (result.imageFiles) {
        for (const name of result.imageFiles) files.add(name);
      } else stats.images += result.imagesSaved || 0;
      if (needsImages(result)) stats.imageNotes++;
    } else if (result?.code === 'ARTICLE_PRIVATE') stats.unavailable++;
    else if (result?.status === 'failed') {
      stats.failed++;
      if (retryableArticle(result)) stats.retryable++;
    } else stats.pending++;
  }
  stats.images += files.size;
  return stats;
}

export function transferLabel(transfer, now = Date.now()) {
  if (!transfer) return '';
  const { processed, total, started, finished, downloaded, unit } = transfer;
  const elapsed = Math.max(0, ((finished ?? now) - started) / 1000);
  const parts = [`已处理 ${processed}/${total} 篇`, `下载 ${downloaded} ${unit}`];
  if (elapsed >= 1 && processed > 0) {
    if (downloaded) parts.push(`平均 ${(downloaded * 60 / elapsed).toFixed(1)} ${unit}/分钟`);
    if (!finished && processed < total) {
      const seconds = Math.ceil(elapsed * (total - processed) / processed);
      parts.push(`预计剩余 ${seconds < 60 ? seconds + ' 秒' : Math.ceil(seconds / 60) + ' 分钟'}`);
    }
  } else if (!finished) parts.push('正在估算速度');
  if (finished) parts.push(`用时 ${Math.ceil(elapsed)} 秒`);
  return parts.join(' · ');
}

// A local ledger can be synced or edited outside the plugin. Validate its scope
// before using URLs for requests or identifiers to select notes.
export async function taskSource(job, filename, checkStop = () => {}) {
  const invalid = () => { throw new ProbeError('INVALID_RECORD', '任务记录与目录不符或已损坏，未切换任务。'); };
  if (typeof job?.account?.biz !== 'string' || !job.account.biz || !Array.isArray(job.articles)
    || !Array.isArray(job.results) || (job.lastIncrement && !Array.isArray(job.lastIncrement.ids))) invalid();
  if (job.results.some(item => typeof item?.id !== 'string' || (item.warnings && !Array.isArray(item.warnings))
    || (item.failedImageIds && !Array.isArray(item.failedImageIds))
    || (item.imageFiles && !Array.isArray(item.imageFiles))
    || (item.missingImages && !Array.isArray(item.missingImages)))) invalid();
  if (job.pendingNewIds && !Array.isArray(job.pendingNewIds)) invalid();
  if (job.pages !== undefined && !Array.isArray(job.pages)) invalid();
  if (job.results.some(item => (item.file !== undefined && typeof item.file !== 'string')
    || (item.duplicateFiles && !Array.isArray(item.duplicateFiles))
    || (item.suspiciousImages && !Array.isArray(item.suspiciousImages)))) invalid();
  if ((job.selection?.ids && !Array.isArray(job.selection.ids))
    || (job.pendingSelectionIds && !Array.isArray(job.pendingSelectionIds))) invalid();
  const type = job.scope?.type || 'history';
  const album = filename.match(/^合集-(\d+)-归档记录\.json$/);
  if (type !== (album ? 'album' : filename === '单篇归档记录.json' ? 'single' : 'history')) invalid();
  const source = catalogSource(type === 'single' ? job.articles[0]?.url : job.source);
  if (album ? (source.type !== 'album' || source.biz !== job.account.biz || source.albumId !== album[1]
    || job.scope.id !== album[1]) : source.type !== 'history') invalid();
  if (album) {
    if (typeof job.scope.title !== 'string') invalid();
    job.scope.url = source.source;
  } else if (job.account.source) job.account.source = source.source;
  const seedBiz = new URL(source.source).searchParams.get('__biz');
  if (seedBiz && seedBiz !== job.account.biz) invalid();
  const ids = new Set(), rows = [];
  for (const article of job.articles) {
    if (ids.size && ids.size % 512 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      checkStop();
    }
    const url = publicArticleUrl(article.url);
    const params = new URL(url).searchParams;
    if (params.has('__biz') && params.get('__biz') !== job.account.biz) invalid();
    if (typeof article.id !== 'string' || typeof article.title !== 'string' || ids.has(article.id)) invalid();
    // Older ledgers can contain a different sub-article index. Validate the
    // account here and let formatArticle reject individual mismatches on save.
    if (!article.id.startsWith(job.account.biz + ':') && article.id !== articleIdentity(url)) invalid();
    ids.add(article.id);
    article.url = url;
    const entry = searchTerms(article);
    if (entry.day === '未知') article.publishedAt = null;
    rows.push(entry);
  }
  byDirectory.set(job.articles, rows);
  return source.source;
}
