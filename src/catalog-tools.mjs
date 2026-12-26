import { articleIdentity, ProbeError, publicArticleUrl } from './core.mjs';
import { catalogSource } from './album.mjs';

export const localDate = value => {
  const date = new Date((value ? Date.parse(value) : NaN) + 8 * 3600000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '未知';
};

export function filterArticles(articles, { query = '', from = '', to = '', newIds = null }) {
  const text = query.trim().toLocaleLowerCase();
  if (!text && !from && !to && !newIds) return articles;
  return articles.filter(article => {
    if (newIds && !newIds.has(article.id)) return false;
    if (text && !article.title.toLocaleLowerCase().includes(text)) return false;
    if (!from && !to) return true;
    const day = localDate(article.publishedAt);
    return day !== '未知' && (!from || day >= from) && (!to || day <= to);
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
    progress(state.pages.length, state.articles.length);
    const page = state.evidence;
    if (state.unresolved) throw uncertain();
    if (!page?.articleCount || page.added !== page.articleCount) return;
    const entries = state.articles.slice(-page.articleCount);
    if (entries.every(article => known.has(article.id))) return { stopAtKnownPage: true };
  });
  if (history.unresolved || (!history.endpointEnd && history.endReason !== 'known_page')) throw uncertain();
  const added = history.articles.filter(article => !known.has(article.id));
  return {
    ...job, articles: added.length ? [...added, ...job.articles] : job.articles,
    lastIncrement: { at: new Date().toISOString(), ids: added.map(article => article.id),
      pages: history.pages.length, endReason: history.endReason },
  };
}

export function retryableArticle(result) {
  return result?.status === 'failed' && !['FILE_CONFLICT', 'ARTICLE_PRIVATE', 'CANCELLED'].includes(result.code);
}

export function needsImages(result) {
  if (!['saved', 'existing'].includes(result?.status)) return false;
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
  const stats = { saved: 0, pending: 0, failed: 0, unavailable: 0, retryable: 0, imageNotes: 0, images: 0 };
  for (const article of articles) {
    const result = results.get(article.id);
    if (['saved', 'existing'].includes(result?.status)) {
      stats.saved++;
      stats.images += result.imagesSaved || 0;
      if (needsImages(result)) stats.imageNotes++;
    } else if (result?.code === 'ARTICLE_PRIVATE') stats.unavailable++;
    else if (result?.status === 'failed') {
      stats.failed++;
      if (retryableArticle(result)) stats.retryable++;
    } else stats.pending++;
  }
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
export function taskSource(job, filename) {
  const invalid = () => { throw new ProbeError('INVALID_RECORD', '任务记录与目录不符或已损坏，未切换任务。'); };
  if (typeof job?.account?.biz !== 'string' || !job.account.biz || !Array.isArray(job.articles)
    || !Array.isArray(job.results) || (job.lastIncrement && !Array.isArray(job.lastIncrement.ids))) invalid();
  if (job.results.some(item => typeof item?.id !== 'string' || (item.warnings && !Array.isArray(item.warnings))
    || (item.failedImageIds && !Array.isArray(item.failedImageIds)))) invalid();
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
  const ids = new Set();
  for (const article of job.articles) {
    const url = publicArticleUrl(article.url);
    const params = new URL(url).searchParams;
    if (params.has('__biz') && params.get('__biz') !== job.account.biz) invalid();
    if (typeof article.id !== 'string' || typeof article.title !== 'string' || ids.has(article.id)) invalid();
    // Older ledgers can contain a different sub-article index. Validate the
    // account here and let formatArticle reject individual mismatches on save.
    if (!article.id.startsWith(job.account.biz + ':') && article.id !== articleIdentity(url)) invalid();
    ids.add(article.id);
    article.url = url;
    if (localDate(article.publishedAt) === '未知') article.publishedAt = null;
  }
  return source.source;
}
