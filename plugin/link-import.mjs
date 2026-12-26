import { Notice, Platform } from 'obsidian';
import { ProbeError, stopBatch } from '../src/core.mjs';
import { singleArticle } from '../src/single-article.mjs';
import { batchLimit } from '../src/batch-plan.mjs';
import { importLink, parseLinks } from '../src/link-import.mjs';
import { singleTask, includeArticle, recordSingle } from './single-task.mjs';

// Resolve only known aliases and verify the actual note before excluding a URL.
// Never fetch an article, open a browser or inspect WeChat caches for a preview.
export async function previewLinks(plugin, text) {
  if (plugin.running) return;
  const root = plugin.archiveRoot();
  plugin.historyConnection = null;
  plugin.running = true; plugin.stopping = false; plugin.checkingFiles = true;
  plugin.update('正在离线解析链接并核对本地笔记…');
  try {
    await plugin.checkpointWrites.catch(() => {});
    const parsed = await parseLinks(text, () => plugin.checkStop());
    const wanted = new Map(parsed.rows.map(row => [row.id, row]));
    let unreadable = 0;
    const lookups = new Map();
    for (const task of wanted.size ? plugin.localTasks() : []) {
      plugin.checkStop();
      const base = task.path.slice(0, task.path.lastIndexOf('/'));
      if (!lookups.has(base)) lookups.set(base, {});
      let job;
      try { job = await plugin.readJob(task.path); }
      catch { unreadable++; continue; }
      if (!Array.isArray(job?.articles) || !job.account?.biz) { unreadable++; continue; }
      for (const [i, article] of job.articles.entries()) {
        if (i && i % 1024 === 0) {
          await new Promise(resolve => setTimeout(resolve, 0));
          plugin.checkStop();
        }
        if (typeof article?.id !== 'string' || typeof article.title !== 'string') continue;
        const byId = wanted.get(article.id), byLink = wanted.get(article.url);
        if (!byId && !byLink) continue;
        const rows = byId && byLink && byId !== byLink ? [byId, byLink] : [byId || byLink];
        if (!article.id.startsWith(job.account.biz + ':') && article.id !== article.url) continue;
        let name;
        try { name = await plugin.findExistingArticle(base, article, true, lookups.get(base)); }
        catch (error) {
          if (error.code === 'CANCELLED') throw error;
          for (const row of rows) row.conflict = true;
        }
        for (const row of rows) {
          row.title = article.title;
          row.account = job.account.nickname;
          row.knownId = article.id;
          if (name) row.saved = true;
        }
      }
    }
    const unique = new Map();
    for (const row of parsed.rows) {
      const key = row.knownId || row.id;
      const previous = unique.get(key);
      if (previous) parsed.duplicates++;
      if (!previous || row.saved || (!previous.saved && previous.short && !row.short)) unique.set(key, row);
    }
    plugin.checkStop();
    const rows = [...unique.values()];
    plugin.update(`已离线解析 ${rows.length} 条不同文章链接。确认后才会请求正文。`);
    return { ...parsed, rows, root, unreadable };
  } finally { plugin.running = false; plugin.checkingFiles = false; plugin.refreshViews(); }
}

const trustedQueues = new WeakSet();
function publicQueue(root, urls) {
  const queue = Object.freeze({ root, urls: Object.freeze(urls) });
  trustedQueues.add(queue);
  return queue;
}
export function cleanImportQueue(queue) {
  if (trustedQueues.has(queue)) return queue;
  if (!queue || typeof queue.root !== 'string' || !Array.isArray(queue.urls)) return;
  const urls = [];
  for (const link of queue.urls) {
    try { urls.push(importLink(link).url); } catch {}
  }
  if (urls.length) return publicQueue(queue.root, urls);
}

export async function importBatch(plugin, preview, selected, limit) {
  if (plugin.running || !plugin.networkReady()) return;
  if (!Platform.isWin && !Platform.isMacOS) return;
  const root = plugin.archiveRoot();
  if (!preview || preview.root !== root) throw new ProbeError('INVALID_FOLDER', '保存目录已变化，请重新解析链接。');
  const prior = plugin.settings.importQueue;
  if (prior && prior.root !== root) {
    throw new ProbeError('INVALID_FOLDER', '其他保存目录还有未完成的导入。请切回原目录继续，或先清除待导入列表。');
  }
  const listed = new Set(preview.rows.map(row => row.url));
  const retained = prior?.urls.filter(url => !listed.has(url)) || [];
  const queued = preview.rows.filter(row => selected.has(row.id) && !row.saved && !row.conflict);
  const items = queued.slice(0, batchLimit(limit));
  if (!items.length) return;
  const downloadImages = plugin.settings.downloadImages;
  plugin.historyConnection = null;
  plugin.running = true; plugin.stopping = false; plugin.completed = 0; plugin.total = items.length;
  plugin.startTransfer(items.length, '篇');
  plugin.update(`正在归档本批 ${items.length} 条链接…`);
  const catalogs = new Map(), seen = new Set();
  const remember = () => {
    const urls = queued.filter(row => !row.saved && !row.error).map(row => row.url);
    for (const url of retained) urls.push(url);
    if (urls.length) plugin.settings.importQueue = publicQueue(root, urls);
    else delete plugin.settings.importQueue;
    return plugin.saveSettings();
  };
  let failed = 0, paused;
  try {
    // Only persist public links after the user explicitly confirms a batch.
    await remember();
    const http = plugin.createHttp(), images = plugin.createImages(), batch = plugin.newBatch(limit);
    for (const row of items) {
      plugin.checkStop();
      let task, article;
      try {
        const link = importLink(row.url);
        if (seen.has(row.knownId || link.id)) { row.saved = true; continue; }
        const html = await plugin.requestArticle(http, link, batch);
        plugin.checkStop();
        const parsed = singleArticle(html, link.url);
        article = parsed.article;
        const account = parsed.account;
        row.title = article.title; row.account = account.nickname;
        if (row.knownId && row.knownId !== row.url && row.knownId !== article.id) {
          throw new ProbeError('ARTICLE_MISMATCH', '链接与本地标识不符。');
        }
        if (!seen.has(article.id)) {
          task = await singleTask(plugin, root, account, catalogs);
          includeArticle(task.job, article);
          const { stopped, ...result } = await plugin.saveArticleFile({
            article, account, base: task.base, http, images, downloadImages, html, batch, lookup: task.lookup });
          recordSingle(plugin, task, result);
          seen.add(article.id);
          row.knownId = article.id;
          if (result.status === 'saved') plugin.transfer.downloaded++;
          row.saved = true;
          if (stopped) throw stopped;
        } else row.saved = true;
      } catch (error) {
        if (stopBatch(error) || ['NETWORK_ERROR', 'FILE_CHANGED'].includes(error.code)) throw error;
        row.error = error.code || 'LOCAL_ERROR';
        failed++;
        if (task && article) {
          task.job.status = 'SINGLE_ARTICLE_FAILED';
          task.job.results = task.job.results.filter(item => item.id !== article.id);
          task.job.results.push({ id: article.id, code: row.error, status: row.error === 'ARTICLE_PRIVATE' ? 'unavailable' : 'failed' });
        }
      } finally {
        if (row.saved || row.error) {
          selected.delete(row.id);
          plugin.transfer.processed++;
          if (row.saved) plugin.completed++;
        }
      }
      plugin.update(`已处理 ${plugin.transfer.processed}/${items.length} 条，本批失败 ${failed} 条。`, { log: false });
    }
  } catch (error) {
    paused = error;
    await plugin.respectLimits(error);
  } finally {
    plugin.finishTransfer();
    // An unresolved short URL can identify a later long URL after the first
    // batch. Do not put that same article back in the network queue.
    for (const row of preview.rows) {
      if (seen.has(row.knownId || row.id)) {
        row.saved = true;
        selected.delete(row.id);
      }
    }
    let writeError = false;
    for (const task of catalogs.values()) {
      try {
        await plugin.checkpoint(task);
        await plugin.writeIndex(task);
        if (plugin.catalog?.manifest === task.manifest) {
          task.job.source = plugin.settings.articleUrl;
          await plugin.setCatalog(task.job, task.base, task.manifest, true);
        }
      } catch { writeError = true; }
    }
    try {
      if (!writeError) await remember();
      if (catalogs.size && plugin.catalog) {
        plugin.lastIndex = plugin.settings.lastIndex = plugin.indexPath(plugin.catalog);
        await plugin.saveSettings();
      }
    } catch { writeError = true; }
    plugin.running = false;
    const summary = `本批已归档或复用 ${plugin.completed} 篇，失败 ${failed} 条。`
      + (plugin.settings.importQueue ? '剩余链接需手动确认。' : '')
      + (failed ? '失败链接可重新粘贴核对。' : '');
    plugin.update((paused ? plugin.friendlyError(paused) + ' ' : '') + summary
      + (writeError ? ' 记录写入失败，请检查笔记库并重新核对链接。' : ''));
    if (writeError) new Notice('导入记录未能全部写入。');
  }
}
