import { Notice, Platform } from 'obsidian';
import { verifyUnlistedNotes } from './notes.mjs';
import { queueChanged, queueUrls, saveQueue } from './import-queue.mjs';
import { ProbeError, stopBatch } from '../src/core.mjs';
import { singleArticle } from '../src/single-article.mjs';
import { batchLimit } from '../src/batch-plan.mjs';
import { importLink, parseLinks } from '../src/link-import.mjs';
import { singleTask, includeArticle, recordSingle, singleFailure, persistSingles } from './single-task.mjs';

// The same offline pass is used for the preview and again for just the
// confirmed rows. It never fills a newly empty slot from outside that batch.
async function resolveNotes(plugin, root, rows, lookups = new Map()) {
  const tasks = rows.length ? plugin.localTasks() : [];
  const wanted = new Map();
  if (tasks.length) {
    for (const row of rows) wanted.set(row.id, row);
    for (const row of rows) if (row.knownId && !wanted.has(row.knownId)) wanted.set(row.knownId, row);
  } else if (!rows.length || !plugin.accountFiles(root).some(folder => plugin.accountFiles(folder.path).length)) {
    return { unreadable: 0 };
  }
  let unreadable = 0, single;
  const accounts = new Map();
  for (const task of tasks) {
    plugin.checkStop();
    const base = task.path.slice(0, task.path.lastIndexOf('/'));
    if (!lookups.has(base)) lookups.set(base, {});
    let job;
    try { job = await plugin.readJob(task.path); }
    catch { unreadable++; continue; }
    if (!Array.isArray(job?.articles) || !job.account?.biz) { unreadable++; continue; }
    accounts.set(base, job.account.biz);
    // Keep at most one matching snapshot for the write phase. Revalidate
    // it after the body request rather than parsing the same large JSON again.
    if (job.scope?.type === 'single' && rows.length <= 30
      && (!single || job.articles.length > single.job.articles.length)
      && rows.some(row => (row.knownId || row.id).startsWith(job.account.biz + ':'))) {
      single = { job, manifest: task.path };
    }
    let last = Date.now();
    for (const [i, article] of job.articles.entries()) {
      if (i && i % 1024 === 0 && Date.now() - last >= 12) {
        await new Promise(resolve => setTimeout(resolve, 0));
        last = Date.now();
        plugin.checkStop();
      }
      if (typeof article?.id !== 'string' || typeof article.title !== 'string') continue;
      const byId = wanted.get(article.id), byLink = wanted.get(article.url);
      if (!byId && !byLink) continue;
      const matches = byId && byLink && byId !== byLink ? [byId, byLink] : [byId || byLink];
      if (!article.id.startsWith(job.account.biz + ':') && article.id !== article.url) continue;
      let name;
      try { name = await plugin.findExistingArticle(base, article, true, lookups.get(base)); }
      catch (error) {
        if (error.code === 'CANCELLED') throw error;
        for (const row of matches) row.conflict = true;
      }
      for (const row of matches) {
        if ((row.knownId && row.knownId !== article.id) || (!row.short && row.id !== article.id)) {
          row.conflict = true;
          continue;
        }
        row.title = article.title;
        row.account = job.account.nickname;
        row.knownId = article.id;
        if (name) row.saved = true;
      }
    }
  }
  const missing = new Map();
  const accountsWanted = new Set();
  for (const row of rows) {
    if (row.saved || row.conflict) continue;
    const id = row.knownId || row.id;
    accountsWanted.add(id.split(':', 1)[0]);
    if (!missing.has(id)) missing.set(id, []);
    missing.get(id).push(row);
  }
  // A synced note can arrive before its ledger or survive a removed ledger.
  for (const folder of plugin.accountFiles(root)) {
    if (!missing.size) break;
    const base = folder.path, name = base.slice(root.length + 1);
    if (!name || name.startsWith('.') || name.includes('/') || !base.startsWith(root + '/')) continue;
    if (accounts.has(base) && !accountsWanted.has(accounts.get(base)) && !accountsWanted.has('https')) continue;
    if (!lookups.has(base)) lookups.set(base, {});
    await verifyUnlistedNotes(plugin, base, accounts.get(base), lookups.get(base), missing);
  }
  return { unreadable, single };
}

// Resolve only known aliases and verify the actual note before excluding a URL.
// Never fetch an article, open a browser or inspect WeChat caches for a preview.
export async function previewLinks(plugin, text, queue) {
  if (plugin.running) return;
  const root = plugin.archiveRoot();
  plugin.historyConnection = null;
  plugin.running = true; plugin.stopping = false; plugin.checkingFiles = true;
  plugin.update('正在离线解析链接并核对本地笔记…');
  try {
    await plugin.checkpointWrites.catch(() => {});
    const parsed = queue ? await queueUrls(plugin, queue, true) : await parseLinks(text, () => plugin.checkStop());
    const { unreadable } = await resolveNotes(plugin, root, parsed.rows);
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
    return { ...parsed, rows, root, unreadable, queue: plugin.settings.importQueue };
  } finally { plugin.running = false; plugin.checkingFiles = false; plugin.refreshViews(); }
}

export async function importBatch(plugin, preview, selected, limit) {
  if (plugin.running || !plugin.networkReady()) return;
  if (!Platform.isWin && !Platform.isMacOS) return;
  const root = plugin.archiveRoot();
  if (!preview || preview.root !== root) throw new ProbeError('INVALID_FOLDER', '保存目录已变化，请重新解析链接。');
  const prior = plugin.settings.importQueue;
  if (prior !== preview.queue) throw queueChanged();
  if (prior && prior.root !== root) {
    throw new ProbeError('INVALID_FOLDER', '其他保存目录还有未完成的导入。请切回原目录继续，或先清除待导入列表。');
  }

  const queued = preview.rows.filter(row => selected.has(row.id) && !row.saved && !row.conflict);
  const items = queued.slice(0, batchLimit(limit));
  if (!items.length) return;
  const downloadImages = plugin.settings.downloadImages;
  plugin.historyConnection = null;
  plugin.running = true; plugin.stopping = false; plugin.completed = 0; plugin.total = items.length;
  plugin.startTransfer(items.length, '篇');
  plugin.update(`正在归档本批 ${items.length} 条链接…`);
  const catalogs = new Map(), seen = new Set(), lookups = new Map();
  let retained = [], ready = false;
  const remember = async () => {
    if (preview.queue !== plugin.settings.importQueue) throw queueChanged();
    const urls = queued.filter(row => !row.saved && !row.error && !row.conflict).map(row => row.url);
    // No task exists to retry an unidentified short URL. Keep only its
    // sanitized public form at the tail for an explicit resume and review.
    for (const row of preview.rows) if (row.error === 'ARTICLE_ID_MISSING' && row.short && !row.saved) urls.push(row.url);
    for (const url of retained) urls.push(url);
    await saveQueue(plugin, root, urls);
    preview.queue = plugin.settings.importQueue;
  };
  let failed = 0, paused;
  try {
    await plugin.checkpointWrites.catch(() => {});
    if (prior) {
      const listed = new Set(preview.rows.map(row => row.url));
      retained = (await queueUrls(plugin, prior)).filter(url => !listed.has(url));
    }
    const { single } = await resolveNotes(plugin, root, items, lookups);
    plugin.checkStop();
    for (const row of items) {
      if (row.saved) seen.add(row.knownId || row.id);
      if (row.conflict) selected.delete(row.id);
    }
    // Persist the approved scope before the first request, never on preview.
    await remember();
    ready = true;
    let http, images;
    const batch = plugin.newBatch(limit);
    for (const row of items) {
      plugin.checkStop();
      if (row.conflict) continue;
      let task, article;
      try {
        const link = importLink(row.url);
        if (seen.has(row.knownId || link.id)) { row.saved = true; continue; }
        http ??= plugin.createHttp();
        images ??= plugin.createImages();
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
          task = await singleTask(plugin, root, account, catalogs, single);
          if (lookups.has(task.base)) task.lookup = lookups.get(task.base);
          includeArticle(task, article);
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
        if (stopBatch(error) || ['NETWORK_ERROR', 'FILE_CHANGED', 'RECORD_CHANGED'].includes(error.code)) throw error;
        row.error = error.code || 'LOCAL_ERROR';
        failed++;
        if (task && article) {
          task.job.status = 'SINGLE_ARTICLE_FAILED';
          singleFailure(task, article, error);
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
      try { await persistSingles(plugin, task); }
      catch (error) {
        writeError = true;
        if (error.code === 'RECORD_CHANGED') paused = error;
      }
    }
    try {
      if (ready && !writeError) await remember();
      if (catalogs.size && plugin.catalog) {
        plugin.lastIndex = plugin.settings.lastIndex = plugin.indexPath(plugin.catalog);
        await plugin.saveSettings();
      }
    } catch (error) {
      writeError = true;
      if (error.code === 'QUEUE_CHANGED') paused = error;
    }
    plugin.running = false;
    const summary = `本批已归档或复用 ${plugin.completed} 篇，失败 ${failed} 条。`
      + (plugin.settings.importQueue ? '剩余链接需手动确认。' : '')
      + (items.some(row => row.short && row.error === 'ARTICLE_ID_MISSING')
        ? '未识别的短链接已保留，请稍后点击“继续上次导入”核对。' : failed ? '失败链接可重新粘贴核对。' : '');
    plugin.update((paused ? plugin.friendlyError(paused) + ' ' : '') + summary
      + (writeError ? ' 记录写入失败，请检查笔记库并重新核对链接。' : ''));
    if (writeError) new Notice('导入记录未能全部写入。');
  }
}
