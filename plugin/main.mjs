import { randomUUID } from 'node:crypto';
import { ArticleList } from './virtual-list.mjs';
import { Plugin, ItemView, PluginSettingTab, Setting, Notice, normalizePath, Platform, addIcon, setIcon } from 'obsidian';
import { findNote, noteArticleId, inspectNotes } from './notes.mjs';
import { WechatHttp, HistoryProvider, ProbeError, parseArticle, historyHome, enumerateHistory, fingerprint, stopBatch } from '../src/core.mjs';
import { discoverCaches, scanCaches } from '../src/cache.mjs';
import { inspectTargetCache } from '../src/chromium-cache.mjs';
import { ImageClient, formatArticle, noteName, safeName } from '../src/article-format.mjs';
import { nativeFetch } from '../src/node-fetch.mjs';
import { archiveIndex, generatedIndex } from '../src/archive-index.mjs';
import { statusLabels, filterArticles, canCheckUpdates, recentArticles, catalogStats, needsImages,
  resultMap, retryableArticle, searchTerms, taskSource, transferLabel } from '../src/catalog-tools.mjs';
import { imageInventory, imageNames, localEmbeds, originalImages, repairImages } from '../src/retry-images.mjs';
import { catalogSource, AlbumProvider, enumerateAlbum } from '../src/album.mjs';
import { singleArticle } from '../src/single-article.mjs';
import { directoryKey, refreshPath, selectionPath, selectionRecord, restoreSelection,
  resumePoint, useSelectionFile } from '../src/catalog-storage.mjs';

const VIEW = 'wechat-history-archive-view';
const ICON = 'wechat-history-archive';
const ICON_SVG = '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M82 43V25a11 11 0 0 0-11-11H25a11 11 0 0 0-11 11v37a11 11 0 0 0 11 11h3v13l18-13h10"/><path d="M29 32h33M29 47h20M75 56v30m-10-10 10 10 10-10"/></g>';
const DEFAULTS = { articleUrl: '', outputFolder: '公众号归档', downloadImages: true };
// Upper bounds per manual action, not claims about WeChat's limits.
const PAGE_BATCH = 20;
const MIN_COOLDOWN = 15 * 60 * 1000;
const CHECKPOINT_CHANGES = 50;
const CHECKPOINT_MS = 30_000;
const LEDGER = /^(?:单篇|合集-\d+-)?归档记录\.json$/;

function settingsForStorage(settings) {
  let articleUrl = '';
  try { articleUrl = catalogSource(settings.articleUrl).source; } catch {}
  const saved = { articleUrl, outputFolder: settings.outputFolder, downloadImages: settings.downloadImages };
  for (const key of ['lastIndex', 'lastCatalog']) {
    if (typeof settings[key] === 'string') saved[key] = settings[key];
  }
  if (Number.isFinite(settings.pausedUntil) && settings.pausedUntil > Date.now()) saved.pausedUntil = settings.pausedUntil;
  return saved;
}

// Resume at the unfinished item, so persistent failures at the start of a
// long retry queue cannot consume the entire budget on every manual click.
function retryQueue(articles, from, eligible) {
  const queue = articles.filter(eligible);
  const start = from ? queue.findIndex(item => item.id === from) : 0;
  return start > 0 ? queue.slice(start) : queue;
}

function folderSetting(value) {
  const normalized = normalizePath(value.trim());
  if (!normalized || normalized.startsWith('/') || /[:\\]/.test(normalized) || normalized.split('/').some(part => part === '..' || part.startsWith('.'))) {
    throw new ProbeError('INVALID_FOLDER', '保存目录应为笔记库内的普通文件夹，例如：公众号归档。');
  }
  return normalized;
}

export default class WechatArchivePlugin extends Plugin {
  async onload() {
    const stored = (await this.loadData()) || {};
    this.settings = settingsForStorage({ ...DEFAULTS, ...stored });
    // Remove old pasted session parameters before any network request or UI action.
    if (stored.articleUrl && stored.articleUrl !== this.settings.articleUrl) await this.saveSettings();
    this.lastIndex = this.settings.lastIndex || '';
    this.running = false; this.stopping = false; this.logs = [];
    this.fetchingCatalog = false; this.unloading = false; this.saveAfterFetch = null;
    this.checkpointWrites = Promise.resolve(); this.catalogArticleIds = new Set();
    this.catalog = null; this.selected = new Set(); this.savedIds = new Set();
    this.status = Platform.isMacOS
      ? '准备就绪。可保存单篇文章和公开合集；获取公众号历史目录需要已登录的 Mac 微信 4.x，以及可读取的网页缓存。'
      : '准备就绪。粘贴文章链接可直接保存单篇；获取公众号历史目录需要先登录电脑微信。'; this.completed = 0; this.total = 0;
    this.lastSingleFile = '';
    this.historyConnection = null;
    addIcon(ICON, ICON_SVG);
    this.registerView(VIEW, leaf => new ArchiveView(leaf, this));
    const ribbon = this.addRibbonIcon(ICON, '打开微信公众号归档', () => this.open());
    ribbon.addClass('wechat-history-ribbon');
    const statusBar = this.addStatusBarItem();
    statusBar.addClass('wechat-history-status-entry');
    const launcher = statusBar.createEl('button', {
      cls: 'wechat-history-launcher',
      attr: { type: 'button', title: '打开微信公众号归档面板', 'aria-label': '打开微信公众号归档面板' },
    });
    setIcon(launcher.createSpan({ cls: 'wechat-history-launcher-icon', attr: { 'aria-hidden': 'true' } }), ICON);
    launcher.createSpan({ text: '微信公众号归档' });
    this.registerDomEvent(launcher, 'click', () => this.open());
    this.addCommand({ id: 'open', name: '打开归档面板', callback: () => this.open() });
    this.addSettingTab(new ArchiveSettings(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      if (!this.stopping && !this.running && !this.catalog) return this.restoreCatalog();
    });
  }
  onunload() {
    this.unloading = true; this.stopping = true; this.historyConnection = null; this.saveAfterFetch = null;
    clearInterval(this.transferTimer);
  }
  startTransfer(total, unit) {
    this.transfer = { started: Date.now(), total, processed: 0, downloaded: 0, unit };
    this.transferTimer = setInterval(() => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
        if (leaf.view instanceof ArchiveView) leaf.view.refreshTransfer();
      }
    }, 1000);
  }
  finishTransfer() {
    clearInterval(this.transferTimer);
    this.transfer.finished = Date.now();
  }
  async open() {
    const existing = this.app.workspace.getLeavesOfType(VIEW)[0];
    const leaf = existing || this.app.workspace.getLeaf(true);
    if (!existing) await leaf.setViewState({ type: VIEW, active: true });
    else await leaf.loadIfDeferred?.();
    this.app.workspace.revealLeaf(leaf);
  }
  update(message, { log = true } = {}) {
    this.status = message;
    if (log) { this.logs.push(`${new Date().toLocaleTimeString()}  ${message}`); this.logs = this.logs.slice(-40); }
    this.refreshViews();
  }
  checkStop() { if (this.stopping) throw new ProbeError('CANCELLED', '任务已停止。已保存的文章会保留，可继续保存剩余勾选文章。'); }
  async saveSettings() {
    if (this.historyConnection && !this.connectionMatchesSettings()) {
      this.historyConnection = null; this.refreshViews();
    }
    await this.saveData(settingsForStorage(this.settings));
  }
  async ensureFolder(folder) {
    let current = '';
    for (const part of folder.split('/')) {
      current = current ? current + '/' + part : part;
      if (!this.app.vault.getAbstractFileByPath(current)) await this.app.vault.createFolder(current);
    }
  }
  async writeText(file, content) {
    const existing = this.app.vault.getAbstractFileByPath(file);
    if (existing) await this.app.vault.modify(existing, content);
    else await this.app.vault.create(file, content);
  }
  createHttp() { return this.httpClient ??= new WechatHttp({ fetchImpl: nativeFetch, checkStop: () => this.checkStop() }); }
  createImages() { return this.imageClient ??= new ImageClient(nativeFetch, () => this.checkStop()); }
  networkReady() {
    if (!(this.settings.pausedUntil > Date.now())) return true;
    this.historyConnection = null;
    this.update(`微信请求已暂停。请在 ${new Date(this.settings.pausedUntil).toLocaleString()} 后手动继续，本地检查仍可使用。`);
    return false;
  }
  async respectLimits(error) {
    if (!['RATE_LIMITED', 'VERIFICATION_REQUIRED'].includes(error?.code)) return;
    this.historyConnection = null; this.saveAfterFetch = null;
    if (error.code === 'RATE_LIMITED') {
      this.settings.pausedUntil = Math.max(Date.now() + MIN_COOLDOWN, error.details?.until || 0);
      try { await this.saveSettings(); }
      catch { new Notice('暂停时间未能写入设置，请勿立即重试。'); }
    }
  }
  newBatch() {
    return { articles: 30, images: 150, failedImages: new Map(), downloaded: 0 };
  }
  async requestArticle(http, article, batch) {
    this.checkStop();
    if (batch.articles <= 0) throw new ProbeError('BATCH_LIMIT', '本批已请求 30 篇正文，进度已保留。请稍后手动继续。');
    batch.articles--;
    return (await http.get(article.url)).body;
  }
  accountFiles(base) {
    return this.app.vault.getAbstractFileByPath(base)?.children || [];
  }
  async findExistingArticle(base, article, strict = true, lookup = {}) {
    return findNote(this, base, article, strict, lookup);
  }
  hasImage(base, name) {
    const file = this.app.vault.getAbstractFileByPath(`${base}/附件/${name}`);
    return Boolean(file && !file.children && file.stat?.size !== 0);
  }
  async saveImage(base, images, url, batch) {
    this.checkStop();
    const existing = imageNames(url).find(name => this.hasImage(base, name));
    if (existing) return `附件/${existing}`;
    if (batch.failedImages.has(url)) throw batch.failedImages.get(url);
    const countRequest = () => {
      if (batch.images <= 0) throw new ProbeError('BATCH_LIMIT', '本批已达 150 次图片请求，已下载的图片会复用。请稍后手动继续。');
      batch.images--;
    };
    countRequest();
    try {
      const image = await images.get(url, countRequest); this.checkStop();
      const name = `${fingerprint(url).slice(0, 24)}.${image.extension}`;
      const destination = `${base}/附件/${name}`;
      await this.ensureFolder(`${base}/附件`);
      this.checkStop();
      if (!this.app.vault.getAbstractFileByPath(destination)) {
        await this.app.vault.createBinary(destination, image.data.buffer.slice(image.data.byteOffset, image.data.byteOffset + image.data.byteLength));
        batch.downloaded++;
      }
      if (!this.hasImage(base, name)) throw new ProbeError('IMAGE_CONFLICT', '附件路径存在冲突，已保留原文件。');
      return `附件/${name}`;
    } catch (error) {
      if (!stopBatch(error)) batch.failedImages.set(url, error);
      throw error;
    }
  }
  async saveArticleFile({ article, account, base, http, images, downloadImages, html, lookup, batch = this.newBatch() }) {
    this.checkStop();
    const existing = await this.findExistingArticle(base, article, true, lookup);
    if (existing) return { id: article.id, status: 'existing', file: existing };
    const body = html ?? await this.requestArticle(http, article, batch);
    this.checkStop();
    const imageFiles = new Set();
    const formatted = await formatArticle({ html: body, article, account, stop: () => this.stopping,
      saveImage: downloadImages ? async url => {
        const path = await this.saveImage(base, images, url, batch);
        imageFiles.add(path.slice('附件/'.length));
        return path;
      } : undefined,
    });
    const filename = noteName(article);
    this.checkStop(); await this.app.vault.create(`${base}/${filename}`, formatted.markdown);
    return { id: article.id, file: filename, status: 'saved', imagesSaved: imageFiles.size,
      ...(imageFiles.size ? { imageFiles: [...imageFiles] } : {}),
      ...(formatted.failedImageIds.length ? { failedImageIds: formatted.failedImageIds } : {}), warnings: formatted.warnings };
  }
  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
      if (leaf.view instanceof ArchiveView) leaf.view.refresh();
    }
  }
  clearCatalog() {
    this.transfer = null; this.total = 0; this.completed = 0;
    this.catalog = null; this.selected = new Set(); this.savedIds = new Set(); this.catalogArticleIds = new Set(); this.refreshViews();
  }
  canSelectArticles() { return !this.running || (this.fetchingCatalog && !this.stopping && !this.committing); }
  async selectionChanged() {
    if (!this.canSelectArticles() || !this.catalog) return;
    const catalog = this.catalog;
    catalog.selectionEdited = true;
    catalog.selectionVersionUI = (catalog.selectionVersionUI || 0) + 1;
    this.refreshViews();
    try {
      if (useSelectionFile(catalog.job) && !this.fetchingCatalog) {
        // Only the latest intent waiting behind an in-flight write is needed.
        const version = catalog.selectionVersion = (catalog.selectionVersion || 0) + 1;
        const selected = this.selected;
        await this.queueWrite(async () => {
          if (version !== catalog.selectionVersion) return;
          const data = selectionRecord(catalog.job, selected, catalog.pendingSelection);
          const file = selectionPath(catalog.manifest);
          const current = await this.readJob(file);
          if (current && (current.type !== data.type || current.biz !== data.biz)) {
            throw new ProbeError('FILE_CONFLICT', '勾选记录文件冲突。');
          }
          await this.writeText(file, JSON.stringify(data));
        });
      } else {
        this.captureSelection(catalog);
        await this.checkpoint(catalog);
      }
    } catch { this.update('勾选已保留在当前面板，但记录写入失败，请检查笔记库是否可写。'); }
  }
  captureSelection(catalog) {
    catalog.job.selection = { ids: [...this.selected] };
    const pending = catalog.pendingSelection;
    if (pending.size) catalog.job.pendingSelectionIds = [...pending];
    else delete catalog.job.pendingSelectionIds;
  }
  stopTask() {
    this.saveAfterFetch = null; this.stopping = true; this.historyConnection = null;
    this.update(this.checkingFiles ? '正在停止本地检查。' : this.checkingUpdates ? '正在停止检查，旧目录将保留。' : this.fetchingCatalog
      ? '正在停止拉取；当前请求结束后保留已取得的目录和勾选，可直接保存文章。'
      : '正在停止，当前请求结束后将保留进度。');
  }
  catalogMatchesSettings() {
    if (!this.catalog) return false;
    try {
      return catalogSource(this.settings.articleUrl).source === this.catalog.job.source
        && folderSetting(this.settings.outputFolder) === this.catalog.root;
    } catch { return false; }
  }
  async setCatalog(job, base, manifest, restore = false, incoming = null) {
    const sameJob = this.catalog?.job === job;
    if (!sameJob) {
      this.catalog = { job, base, manifest, root: base.slice(0, base.lastIndexOf('/')),
        lookup: {}, pendingSelection: new Set(job.pendingSelectionIds || []) };
      this.catalogArticleIds = new Set();
      this.savedIds = new Set();
      this.selected = new Set();
    }
    const catalog = this.catalog;
    const pending = catalog.pendingSelection;
    if (!sameJob && restore) {
      for (const id of job.selection?.ids || []) pending.add(id);
    }
    const results = sameJob ? catalog.resultsById : resultMap(job);
    catalog.resultsById = results;
    let count = 0;
    for (const article of sameJob && incoming ? incoming : job.articles) {
      if (this.catalogArticleIds.has(article.id)) continue;
      searchTerms(article);
      const filename = await this.findExistingArticle(base, article, false, catalog.lookup);
      this.catalogArticleIds.add(article.id);
      const wasSelected = pending.delete(article.id);
      const prior = results.get(article.id);
      if (!filename) {
        if (wasSelected) this.selected.add(article.id);
        if (['saved', 'existing'].includes(prior?.status)) results.set(article.id, { ...prior, status: 'missing' });
      } else {
        this.savedIds.add(article.id);
        if (!['saved', 'existing', 'missing'].includes(prior?.status)) {
          results.set(article.id, { id: article.id, status: 'existing', file: filename });
        } else results.set(article.id, { ...prior, status: prior.status === 'missing' ? 'existing' : prior.status, file: filename });
      }
      if (++count % 512 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (this.unloading || this.checkingFiles) this.checkStop();
      }
    }
    if (!incoming || !sameJob) {
      job.results = [...results.values()];
      if (job.endpointExhausted && !restore) pending.clear();
      if (pending.size) job.pendingSelectionIds = [...pending];
      else delete job.pendingSelectionIds;
      if (!incoming && (job.pendingNewIds || job.lastIncrement)) {
        job.pendingNewIds = (job.pendingNewIds ?? job.lastIncrement.ids).filter(id => this.catalogArticleIds.has(id) && !this.savedIds.has(id));
      }
    }
    if (!sameJob && restore && job.scope?.type !== 'single') {
      const stage = await this.readJob(refreshPath(manifest)).catch(() => null);
      catalog.canResumeRefresh = Boolean(stage?.refreshBase && stage.refreshBase === directoryKey(job) && resumePoint(stage));
    }
    catalog.version = (catalog.version || 0) + 1;
  }
  localTasks() {
    const tasks = [];
    const root = folderSetting(this.settings.outputFolder);
    for (const folder of this.accountFiles(root)) {
      const name = folder.path.slice(root.length + 1);
      if (!name || name.startsWith('.') || name.includes('/')) continue;
      const files = this.accountFiles(folder.path);
      for (const file of files) {
        const filename = file.path.slice(folder.path.length + 1);
        if (!LEDGER.test(filename)) continue;
        const album = filename.match(/^合集-(\d+)-/);
        const albumIndex = album && files.find(item => item.path.endsWith(`[${album[1]}].md`) && item.path.startsWith(folder.path + '/合集-'));
        const label = album ? (albumIndex?.path.slice(folder.path.length + 1, -3) || `合集 ${album[1]}`)
          : filename === '单篇归档记录.json' ? '单篇归档' : '历史目录';
        tasks.push({ path: file.path, label: `${name} · ${label}` });
      }
    }
    return tasks.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }
  async switchTask(manifest) {
    if (this.running || !manifest) return;
    const previous = { catalog: this.catalog, selected: this.selected, savedIds: this.savedIds,
      catalogArticleIds: this.catalogArticleIds, settings: this.settings, lastIndex: this.lastIndex };
    this.running = true; this.stopping = false; this.historyConnection = null;
    this.checkingFiles = true;
    this.update('正在读取本地任务…');
    try {
      await this.checkpointWrites.catch(() => {});
      if (!this.localTasks().some(task => task.path === manifest)) throw new ProbeError('INVALID_RECORD', '没有找到该任务，请刷新本地任务列表。');
      const base = folderSetting(manifest.slice(0, manifest.lastIndexOf('/')));
      const job = await this.readJob(manifest);
      const source = await taskSource(job, manifest.slice(base.length + 1), () => this.checkStop());
      job.source = source;
      if (job.seedArticleFound === false) job.endpointExhausted = false;
      await this.setCatalog(job, base, manifest, true);
      this.checkStop();
      this.lastIndex = this.indexPath(this.catalog);
      this.settings = { ...this.settings, articleUrl: source, lastCatalog: manifest, lastIndex: this.lastIndex };
      await this.saveSettings();
      this.completed = 0; this.total = 0; this.transfer = null; this.lastSingleFile = ''; this.logs = [];
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
        if (leaf.view instanceof ArchiveView) leaf.view.urlInput?.setValue(source);
      }
      this.update(`已切换到「${this.catalogLabel(job)}」，共 ${job.articles.length} 篇。`);
    } catch (error) {
      Object.assign(this, previous);
      this.update(this.friendlyError(error));
    } finally { this.running = false; this.checkingFiles = false; this.refreshViews(); }
  }
  async restoreCatalog() {
    if (this.running || this.unloading) return;
    const manifest = this.settings.lastCatalog || this.lastIndex.replace(/公众号归档索引\.md$/, '归档记录.json');
    if (!manifest || !manifest.includes('/') || !LEDGER.test(manifest.split('/').at(-1))) return;
    this.running = true; this.stopping = false; this.checkingFiles = true;
    this.refreshViews();
    try {
      const base = folderSetting(manifest.slice(0, manifest.lastIndexOf('/')));
      const existing = this.app.vault.getAbstractFileByPath(manifest);
      if (!existing) return;
      const job = await this.readJob(manifest);
      job.source = await taskSource(job, manifest.slice(base.length + 1), () => this.checkStop());
      if (!job.endpointExhausted && !job.articles.length) return;
      if (base.slice(0, base.lastIndexOf('/')) !== folderSetting(this.settings.outputFolder)) return;
      if (job.source !== this.settings.articleUrl) {
        // A full refresh may have been started from another article of this
        // account. Only accept that source when its own draft matches the
        // previous directory. An arbitrary paste must not select an old task.
        const draft = await this.readJob(refreshPath(manifest));
        if (draft?.source !== this.settings.articleUrl || draft.account?.biz !== job.account.biz
          || draft.scope?.type !== 'history' || draft.refreshBase !== directoryKey(job)) return;
        job.source = draft.source;
      }
      if (job.seedArticleFound === false) job.endpointExhausted = false;
      if (!job.endpointExhausted) job.directoryStatus = job.directoryStatus === 'INCOMPLETE' ? 'INCOMPLETE' : 'PAUSED';
      await this.setCatalog(job, base, manifest, true);
      this.checkStop();
      if (!this.catalogMatchesSettings()) { this.clearCatalog(); return; }
      const partial = job.scope?.type !== 'single' && !job.endpointExhausted;
      this.status = `已载入「${this.catalogLabel(job)}」的${partial ? '部分目录（尚未拉完）' : '本地目录'}，共 ${job.articles.length} 篇。可勾选保存${partial ? '，或重新拉取目录。' : '。'}`;
      this.refreshViews();
    } catch (error) {
      this.clearCatalog();
      if (error.code === 'CANCELLED') this.status = '已停止载入，原有目录和笔记保持不变。';
      else this.status = '未能载入上一次目录，请在本地任务中核对归档记录。';
    } finally { this.running = false; this.checkingFiles = false; this.refreshViews(); }
  }
  articleState(article) {
    const result = this.catalog?.resultsById.get(article.id);
    if (result?.readError) return '无法读取，请检查文件';
    if (result?.code === 'FILE_CONFLICT') return '文件来源冲突，已跳过';
    if (result?.status === 'missing' && this.catalog.audit) return '笔记缺失，可重新勾选';
    if (result?.duplicateFiles?.length) return `重复笔记（${result.duplicateFiles.length + 1} 份）`;
    if (result?.missingImages?.length) return `已保存，缺 ${result.missingImages.length} 张图`;
    if (this.savedIds.has(article.id)) return needsImages(result) ? '已保存，待补图' : '已保存';
    if (result?.code === 'ARTICLE_PRIVATE') return '访问受限';
    return result?.status === 'failed' ? '保存失败，可重试' : '未保存';
  }
  queueWrite(write) {
    this.checkpointWrites = this.checkpointWrites.catch(() => {}).then(write);
    return this.checkpointWrites;
  }
  checkpoint(catalog) {
    // A staged refresh never writes the main ledger before final validation.
    const { job, manifest } = catalog;
    const path = job.refreshBase ? refreshPath(manifest) : manifest;
    return this.queueWrite(async () => {
      const revision = randomUUID();
      const record = { ...job, updatedAt: new Date().toISOString(), revision };
      await this.writeText(path, JSON.stringify(record, null, job.articles.length >= 500 ? 0 : 2));
      job.updatedAt = record.updatedAt;
      job.revision = revision;
    });
  }
  catalogLabel(job) {
    if (job.scope?.type === 'single') return `${job.account.nickname} / 单篇归档`;
    return job.scope?.type === 'album' ? `${job.account.nickname} / ${job.scope.title}` : job.account.nickname;
  }
  async readJob(file) {
    const existing = this.app.vault.getAbstractFileByPath(file);
    if (!existing) return null;
    let job;
    try { job = JSON.parse(await this.app.vault.read(existing)); }
    catch { throw new ProbeError('INVALID_RECORD', '已有归档记录无法读取，请检查该文件后重试。'); }
    if (LEDGER.test(file.split('/').at(-1)) && Array.isArray(job?.articles) && useSelectionFile(job)) {
      try { restoreSelection(job, await this.readJob(selectionPath(file))); }
      catch {
        // A damaged sidecar must never cause an older, broader selection to run.
        job.selection = { ids: [] }; delete job.pendingSelectionIds;
        new Notice('勾选记录损坏，本次仅载入目录，请重新核对勾选。');
      }
    }
    return job;
  }
  indexPath(catalog) {
    const scope = catalog.job.scope;
    return scope?.type === 'album'
      ? `${catalog.base}/合集-${safeName(scope.title, 70)} [${scope.id}].md`
      : scope?.type === 'single' ? `${catalog.base}/单篇归档索引.md`
      : `${catalog.base}/公众号归档索引.md`;
  }
  async writeIndex(catalog) {
    if (catalog.job.refreshBase) return;
    this.lastIndex = this.indexPath(catalog);
    await this.writeText(this.lastIndex, archiveIndex(catalog.job));
    this.settings.lastIndex = this.lastIndex;
    if (catalog.job.scope?.type !== 'single') this.settings.lastCatalog = catalog.manifest;
    await this.saveSettings();
  }
  connectionMatchesSettings(connection = this.historyConnection) {
    if (!connection) return false;
    try {
      return catalogSource(this.settings.articleUrl).source === connection.source
        && folderSetting(this.settings.outputFolder) === connection.root;
    } catch { return false; }
  }
  async retryHistoryConnection(automatic = false) {
    const connection = this.historyConnection;
    if (this.running || this.stopping || !connection) return;
    if (!this.connectionMatchesSettings(connection)) {
      this.historyConnection = null; this.refreshViews(); return;
    }
    // One automatic retry belongs to the user's directory request. Do not poll
    // caches or retry indefinitely whenever the application receives focus.
    if (automatic && (!connection.autoRetry || Date.now() > connection.expiresAt)) {
      if (connection.autoRetry) {
        connection.autoRetry = false;
        this.update('自动重试等待已结束。打开微信主页后，可点击“重新检测连接”。');
      }
      return;
    }
    connection.autoRetry = false;
    if (connection.incremental) return this.checkUpdates(automatic);
    await this.fetchCatalog({ retryConnection: connection, automatic });
  }
  cancelHistoryConnection() {
    if (this.running) return;
    this.historyConnection = null;
    this.update('已取消等待微信连接。需要时可再次获取文章目录。');
  }
  async homepageLink() {
    if (this.running || !this.networkReady()) return;
    try {
      const target = catalogSource(this.settings.articleUrl);
      if (target.type === 'album') {
        await navigator.clipboard.writeText(target.source);
        this.update('已复制合集链接。可直接点击“获取文章目录”；如微信要求验证，请先在电脑微信内打开此链接。');
        return;
      }
      const source = target.source;
      const connection = this.connectionMatchesSettings() ? this.historyConnection : null;
      let account = connection?.account;
      if (!account) {
        this.update('正在识别公众号…');
        account = parseArticle((await this.createHttp().get(source)).body, source);
      }
      await navigator.clipboard.writeText(historyHome(account.biz));
      this.update(`已复制「${account.nickname}」的备用主页链接。请在电脑微信内打开。${connection?.autoRetry ? '返回 Obsidian 后会自动重试一次。' : '打开后点击“重新检测连接”或“获取文章目录”。'}`);
    } catch (error) { await this.respectLimits(error); this.update(this.friendlyError(error)); }
  }
  friendlyError(error) {
    const messages = {
      AUTH_REQUIRED: '未连接到可用的微信页面。请在电脑微信内重新打开目标公众号主页，再开始归档。',
      CACHE_ROOT_MISSING: Platform.isMacOS
        ? '没有找到支持的 Mac 微信 4.x 网页缓存。请在微信内打开目标公众号主页后重试；单篇文章和公开合集仍可直接保存。'
        : '没有找到支持的微信网页缓存。请在 Windows 微信内打开目标公众号主页后重试。',
      CACHE_ACCESS_DENIED: Platform.isMacOS
        ? '系统未允许 Obsidian 读取微信网页缓存，历史目录已停止。若出现“访问其他 App 的数据”提示，需要允许后才能读取微信网页缓存；也可在系统设置中检查。单篇文章和公开合集无需这项权限。'
        : '系统未允许 Obsidian 读取微信网页缓存，历史目录已停止。请检查系统权限；单篇文章和公开合集无需这项权限。',
      CACHE_FORMAT_UNSUPPORTED: '微信网页缓存格式暂不兼容，历史目录已停止。仍可保存单篇文章和公开合集。',
      RATE_LIMITED: this.settings.pausedUntil
        ? `微信暂时限制了请求，已停止采集。请在 ${new Date(this.settings.pausedUntil).toLocaleString()} 后手动继续。`
        : '微信暂时限制了请求，已停止采集。请稍后再试。',
      PAGE_LIMIT: '本批目录已达到上限，进度已保留。请稍后手动继续。',
      NETWORK_ERROR: '连接微信失败。请检查网络后再试，已保存的文章会保留。',
      VERIFICATION_REQUIRED: '微信要求完成验证。请先在微信中正常打开文章，完成验证后再试。',
      ALBUM_ACCESS_REQUIRED: '微信未允许读取该合集。请在微信中确认合集可以打开后重试。',
    };
    return messages[error?.code] || (error instanceof ProbeError ? error.message : '任务遇到本地错误，已保存的文章会保留。');
  }
  async saveSingleArticle() {
    if (this.running || !this.networkReady()) return;
    if (!Platform.isWin && !Platform.isMacOS) { new Notice('当前插件支持 Windows 和 macOS 桌面版。'); return; }
    this.historyConnection = null;
    this.transfer = null;
    this.running = true; this.stopping = false; this.logs = []; this.completed = 0; this.total = 1; this.lastSingleFile = '';
    const downloadImages = this.settings.downloadImages;
    let catalog; let article;
    try {
      const target = catalogSource(this.settings.articleUrl);
      if (target.type === 'album') throw new ProbeError('SINGLE_ARTICLE_REQUIRED', '单篇保存需要文章链接。合集请使用“获取文章目录”后勾选保存。');
      const root = folderSetting(this.settings.outputFolder);
      this.settings.articleUrl = target.source; await this.saveSettings();
      this.update('正在读取这篇文章…');
      const http = this.createHttp();
      const { body } = await http.get(target.source);
      this.checkStop();
      const parsed = singleArticle(body, target.source); article = parsed.article;
      const account = parsed.account;
      const base = normalizePath(`${root}/${safeName(account.nickname)}`);
      await this.ensureFolder(base);
      const manifest = `${base}/单篇归档记录.json`;
      for (const file of this.accountFiles(base).filter(file => /\/(?:归档记录|单篇归档记录|合集-\d+-归档记录)\.json$/.test(file.path))) {
        const record = await this.readJob(file.path);
        if (record?.account?.biz && record.account.biz !== account.biz) throw new ProbeError('ACCOUNT_MISMATCH', '保存目录属于另一个同名公众号，请更换目录。');
      }
      await this.checkpointWrites.catch(() => {});
      const prior = await this.readJob(manifest);
      if (prior && (prior.scope?.type !== 'single' || !Array.isArray(prior.articles) || !Array.isArray(prior.results))) throw new ProbeError('INVALID_RECORD', '单篇归档记录格式异常，请检查该文件后重试。');
      const job = prior || { version: 1, account, scope: { type: 'single' }, articles: [], results: [], pages: [],
        startedAt: new Date().toISOString(), endpointExhausted: false, fullHistoryVerified: false, credentialsPersisted: false };
      job.articles = job.articles.filter(item => item.id !== article.id); job.articles.push(article);
      job.articles.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
      job.status = 'SAVING_SINGLE'; delete job.error;
      catalog = { job, base, manifest, root };
      await this.checkpoint(catalog);
      const result = await this.saveArticleFile({ article, account, base, http, images: this.createImages(), downloadImages, html: body });
      const previous = job.results.find(item => item.id === article.id && ['saved', 'existing'].includes(item.status));
      job.results = job.results.filter(item => item.id !== article.id);
      job.results.push(result.status === 'existing' && previous ? { ...previous, file: result.file } : result);
      job.status = 'SINGLE_ARTICLE_SAVED'; this.completed = 1;
      this.lastSingleFile = `${base}/${result.file}`;
      if (this.catalog?.base === base && this.catalog.job.articles.some(item => item.id === article.id)) {
        this.savedIds.add(article.id); this.selected.delete(article.id);
        this.catalog.audit = null;
        const active = this.catalog.resultsById.get(article.id);
        if (result.status === 'saved' || !['saved', 'existing'].includes(active?.status)) {
          this.catalog.resultsById.set(article.id, job.results.at(-1));
          this.catalog.version++;
          if (this.catalog.job.pendingNewIds) this.catalog.job.pendingNewIds = this.catalog.job.pendingNewIds.filter(id => id !== article.id);
        }
      }
      this.update(result.status === 'existing' ? `这篇文章已有笔记，已保留原文及修改：「${article.title}」。` : `已保存单篇文章：「${article.title}」。`);
      new Notice(result.status === 'existing' ? '文章已存在，保留已有笔记。' : '单篇文章已保存。');
    } catch (error) {
      await this.respectLimits(error);
      if (catalog) {
        catalog.job.status = error.code === 'CANCELLED' ? 'PAUSED' : 'SINGLE_ARTICLE_FAILED';
        catalog.job.error = { code: error.code || 'LOCAL_ERROR' };
        catalog.job.results = catalog.job.results.filter(item => item.id !== article.id);
        catalog.job.results.push({ id: article.id, status: error.code === 'ARTICLE_PRIVATE' ? 'unavailable' : 'failed', code: error.code || 'LOCAL_ERROR' });
      }
      this.update(this.friendlyError(error));
    } finally {
      if (catalog) {
        try {
          await this.checkpoint(catalog); await this.writeIndex(catalog);
          if (this.catalog?.manifest === catalog.manifest) {
            catalog.job.source = this.settings.articleUrl;
            await this.setCatalog(catalog.job, catalog.base, catalog.manifest, true);
          }
        }
        catch { this.update('单篇处理已停止，但保存记录写入失败。请检查笔记库是否可写。'); }
      }
      this.running = false; this.refreshViews();
    }
  }
  async readHistory(account, http, onPage, resume = null) {
    const roots = await discoverCaches();
    if (!roots.length) throw new ProbeError('CACHE_ROOT_MISSING', '没有找到微信网页缓存。');
    const inspected = Platform.isMacOS ? { candidates: [] }
      : await inspectTargetCache({ roots, biz: account.biz, authorId: account.authorId });
    this.checkStop();
    const raw = await scanCaches({ biz: account.biz, roots, simpleKeysOnly: Platform.isMacOS });
    if (Platform.isMacOS && !raw.candidates.length && (raw.stats.unreadableFiles || raw.stats.unreadableDirectories)) throw new ProbeError('CACHE_ACCESS_DENIED', '无法读取微信网页缓存。');
    if (Platform.isMacOS && !raw.candidates.length && raw.stats.filesRead && raw.stats.unsupportedEntries === raw.stats.filesRead) {
      throw new ProbeError('CACHE_FORMAT_UNSUPPORTED', '微信网页缓存格式暂不兼容。');
    }
    const merged = new Map(raw.candidates.map(candidate => [candidate.identity, candidate]));
    for (const candidate of inspected.candidates) merged.set(candidate.identity, candidate);
    const candidates = [...merged.values()].sort((a, b) => Number(Boolean(b.cachedPage)) - Number(Boolean(a.cachedPage)));
    const provider = new HistoryProvider(http);
    const startOffset = resume?.nextOffset || 0;
    let fields; let firstPage; let pageAttempts = 0;
    for (const candidate of candidates.slice(0, 5)) {
      this.checkStop();
      try {
        const trial = await provider.prepare(account.biz, candidate);
        pageAttempts++;
        const page = await provider.page(account.biz, trial, startOffset);
        if (page.articles.length || (resume && page.messageCount === 0 && page.canContinue === false)) { fields = trial; firstPage = page; break; }
      } catch (error) { if (error.code !== 'AUTH_REQUIRED') throw error; }
    }
    if (!fields) throw new ProbeError('AUTH_REQUIRED', '缓存会话未通过验证。');
    this.update(resume ? `已连接微信，正在从已取得的 ${resume.articles.length} 篇继续读取历史目录…` : '已连接微信，正在获取历史文章目录…');
    return enumerateHistory({ firstPage, maxPages: PAGE_BATCH - pageAttempts + 1, initialArticles: resume?.articles || [], initialPages: resume?.pages || [],
      fetchPage: async offset => { this.checkStop(); return provider.page(account.biz, fields, offset); }, onPage,
    });
  }
  async checkUpdates(automatic = false) {
    if (this.running || !this.catalogMatchesSettings() || !canCheckUpdates(this.catalog.job) || !this.networkReady()) return;
    if (!Platform.isWin && !Platform.isMacOS) return;
    const current = this.catalog;
    const { job, base, manifest, root } = current;
    this.running = true; this.checkingUpdates = true; this.stopping = false;
    this.historyConnection = null; this.transfer = null; this.total = 0; this.completed = 0;
    this.update(`正在检查「${job.account.nickname}」的新文章…`);
    let pages = 0, committed = false;
    try {
      await this.checkpointWrites.catch(() => {});
      this.checkStop();
      const latest = await recentArticles(job,
        onPage => this.readHistory(job.account, this.createHttp(), onPage),
        (count, articles) => {
          pages = count;
          this.checkStop();
          this.update(`已检查 ${count} 页、${articles} 篇，正在核对本地目录…`, { log: false });
        });
      this.checkStop();
      // Only look up the new entries. The rest of this catalog is already loaded.
      const lookup = {};
      const results = new Map(current.resultsById);
      const savedIds = new Set(this.savedIds);
      const articleIds = new Set(this.catalogArticleIds);
      for (const article of latest.articles.slice(0, latest.lastIncrement.ids.length)) {
        this.checkStop();
        articleIds.add(article.id);
        searchTerms(article);
        const file = await this.findExistingArticle(base, article, false, lookup);
        if (file) {
          savedIds.add(article.id);
          results.set(article.id, { id: article.id, status: 'existing', file });
        }
      }
      latest.results = [...results.values()];
      latest.pendingNewIds = latest.pendingNewIds.filter(id => !savedIds.has(id));
      if (latest.lastIncrement.ids.length) latest.directoryKey = randomUUID();
      latest.selection = { ids: [...this.selected] };
      this.checkStop();
      const updated = { ...current, job: latest, resultsById: results, lookup, version: (current.version || 0) + 1,
        canResumeRefresh: current.canResumeRefresh && latest.directoryKey === job.directoryKey, audit: null };
      await this.checkpoint(updated);
      committed = true;
      this.catalog = updated; this.savedIds = savedIds; this.catalogArticleIds = articleIds;
      await this.writeIndex(updated);
      this.update(`增量检查完成，新增 ${latest.lastIncrement.ids.length} 篇，目录共 ${latest.articles.length} 篇。已有笔记和勾选已保留。`);
    } catch (error) {
      await this.respectLimits(error);
      if (error.code === 'PAGE_LIMIT') this.update('本批新增检查已达到页数上限，旧目录已保留。较大变动请用完整刷新分批核对。');
      else if (committed) this.update('增量目录已保存，但索引写入失败，请检查笔记库是否可写。');
      else if (!pages && !this.stopping && ['AUTH_REQUIRED', 'CACHE_ROOT_MISSING'].includes(error.code)) {
        this.historyConnection = { account: job.account, source: job.source, root, incremental: true,
          autoRetry: !automatic, expiresAt: Date.now() + 10 * 60 * 1000 };
        this.update('请在电脑微信中打开公众号主页后重新检查新增，旧目录已保留。');
      } else this.update(`${error.code === 'CANCELLED' ? '已停止检查。' : this.friendlyError(error)} 旧目录已保留。`);
    } finally {
      this.checkingUpdates = false; this.running = false; this.refreshViews();
    }
  }
  async fetchCatalog({ retryConnection = null, automatic = false, restart = false } = {}) {
    if (this.running || !this.networkReady()) return;
    if (!Platform.isWin && !Platform.isMacOS) { new Notice('当前插件支持 Windows 和 macOS 桌面版。'); return; }
    if (retryConnection && !this.connectionMatchesSettings(retryConnection)) return;
    const previous = this.catalogMatchesSettings() && this.catalog.job.scope?.type !== 'single' ? {
      catalog: this.catalog, selected: new Set(this.selected), savedIds: new Set(this.savedIds), articleIds: new Set(this.catalogArticleIds),
    } : null;
    this.historyConnection = null;
    this.fetchingCatalog = true; this.saveAfterFetch = null;
    this.running = true; this.stopping = false; this.logs = []; this.completed = 0; this.total = 0;
    this.clearCatalog();
    let catalog, prior, refreshBase, committed = false, canSaveAfterFetch = false;
    try {
      const target = catalogSource(this.settings.articleUrl);
      const source = target.source;
      const root = folderSetting(this.settings.outputFolder);
      this.settings.articleUrl = source; await this.saveSettings();
      this.update(target.type === 'album' ? '正在识别合集…' : '正在识别公众号…');
      const http = this.createHttp();
      let account; let scope; let albumProvider; let firstPage;
      if (target.type === 'album') {
        albumProvider = new AlbumProvider(http);
        firstPage = await albumProvider.page(target);
        account = firstPage.account; scope = firstPage.scope;
      } else {
        account = retryConnection?.account;
        if (!account) {
          const seed = singleArticle((await http.get(source)).body, source);
          account = { ...seed.account, seedId: seed.article.id };
        }
        scope = { type: 'history' };
      }
      this.checkStop();
      const base = normalizePath(`${root}/${safeName(account.nickname || account.biz)}`);
      const manifest = scope.type === 'album' ? `${base}/合集-${scope.id}-归档记录.json` : `${base}/归档记录.json`;
      await this.ensureFolder(base);
      await this.checkpointWrites.catch(() => {});
      const accountJob = await this.readJob(`${base}/归档记录.json`);
      prior = scope.type === 'album' ? await this.readJob(manifest) : accountJob;
      if ([prior, accountJob].some(record => record?.account?.biz && record.account.biz !== account.biz)) throw new ProbeError('ACCOUNT_MISMATCH', '保存目录属于另一个同名公众号，请更换目录。');
      const stage = await this.readJob(refreshPath(manifest));
      if (stage && (!stage.refreshBase || stage.account?.biz !== account.biz)) {
        throw new ProbeError('FILE_CONFLICT', '刷新进度文件来源不符，原文件已保留。');
      }
      if (prior?.endpointExhausted || (prior?.articles?.length && (restart || stage?.refreshBase === directoryKey(prior)))) {
        refreshBase = directoryKey(prior);
      }
      const partial = refreshBase ? stage?.refreshBase === refreshBase ? stage : null : prior;
      const resume = !restart && resumePoint(partial);
      if (resume) await taskSource(partial, manifest.slice(base.length + 1), () => this.checkStop());
      const results = prior ? resultMap(prior) : new Map();
      // Albums can share saved notes, but failed requests belong to one task.
      if (scope.type === 'album') {
        for (const result of accountJob?.results || []) {
          if (!results.has(result.id) && ['saved', 'existing'].includes(result.status)) results.set(result.id, result);
        }
      }
      const job = { version: 1, account, source, scope, status: 'CONNECTING', startedAt: new Date().toISOString(), articles: [], pages: [],
        results: [...results.values()], endpointExhausted: false, directoryStatus: 'FETCHING', fullHistoryVerified: false, credentialsPersisted: false };
      catalog = { job, base, manifest, root };
      if (refreshBase) job.refreshBase = refreshBase;
      const selected = previous?.selected ?? prior?.selection?.ids ?? [];
      const extras = previous?.catalog.pendingSelection ?? prior?.pendingSelectionIds ?? [];
      job.pendingSelectionIds = [...new Set([...selected, ...extras])];
      if (prior?.pendingNewIds || prior?.lastIncrement) job.pendingNewIds = prior.pendingNewIds ?? prior.lastIncrement.ids;
      this.update(scope.type === 'album' ? `正在读取「${scope.title}」的合集目录…` : `正在尝试连接「${account.nickname}」的微信页面；已有连接可直接使用…`);
      let lastWrite = 0, lastCount = 0, lastUpdate = 0;
      const onPage = async state => {
        // Only append a genuinely new batch. Repeated IDs may carry updated
        // metadata, so use the provider's canonical view in that case.
        const count = state.total ?? state.articles.length;
        if (prior && !count) { this.checkStop(); return; }
        const incoming = state.pageArticles;
        const first = !job.pages.length;
        if (!first && incoming && job.articles.length + incoming.length === count) {
          job.articles.push(...incoming);
        } else job.articles = state.articles;
        job.pages = state.pages; job.unresolved = state.unresolved;
        job.status = 'ENUMERATING'; this.total = count;
        await this.setCatalog(job, base, manifest, false, incoming);
        if (this.stopping || count < 500 || Date.now() - lastUpdate >= 120) {
          this.update(this.stopping ? `正在停止拉取，已取得 ${count} 篇文章目录。`
            : `已取得 ${count} 篇文章，正在继续读取${scope.type === 'album' ? '合集' : '历史'}目录。`, { log: false });
          lastUpdate = Date.now();
        }
        // Checkpoint at increasing intervals, with a time bound for slow pages.
        // Always flush on pause, failure or completion. Do not regenerate an
        // entire Markdown index on every response.
        if (first || count - lastCount >= Math.max(250, lastCount / 4) || Date.now() - lastWrite >= CHECKPOINT_MS) {
          this.captureSelection(this.catalog);
          job.results = [...this.catalog.resultsById.values()];
          await this.checkpoint(catalog);
          if (first && !resume && !refreshBase) await this.writeIndex(catalog);
          lastWrite = Date.now(); lastCount = count;
        }
        this.checkStop();
      };
      const history = scope.type === 'album'
        ? await enumerateAlbum({ provider: albumProvider, target, firstPage, onPage, resume, maxPages: PAGE_BATCH, checkStop: () => this.checkStop() })
        : await this.readHistory(account, http, onPage, resume);
      this.checkStop();
      job.articles = history.articles; job.pages = history.pages; job.unresolved = history.unresolved;
      if (scope.type === 'album') {
        job.scope.countVerified = history.countVerified;
      } else {
        job.seedArticleFound = history.articles.some(article => article.id === account.seedId || article.url === source);
        if (!job.seedArticleFound) throw new ProbeError('KNOWN_ARTICLE_MISSING', '无法在历史目录中核实入口文章的标识，不能认定目录完整。');
      }
      if (history.endpointEnd === false || (refreshBase && (history.unresolved || (!history.articles.length && prior.articles.length)))) {
        throw new ProbeError('INCOMPLETE_REFRESH', '刷新结果无法完整核实。');
      }
      await this.setCatalog(job, base, manifest);
      this.checkStop();
      const current = this.catalog;
      if (scope.type === 'album') {
        for (const id of current.resultsById.keys()) if (!this.catalogArticleIds.has(id)) current.resultsById.delete(id);
        job.results = [...current.resultsById.values()];
      }
      if (prior?.endpointExhausted) {
        const oldIds = new Set(prior.articles.map(article => article.id));
        const outstanding = new Set(job.pendingNewIds);
        for (const article of job.articles) {
          if (!oldIds.has(article.id) && !this.savedIds.has(article.id)) outstanding.add(article.id);
        }
        job.pendingNewIds = [...outstanding];
      }
      current.pendingSelection.clear();
      this.captureSelection(current);
      job.endpointExhausted = true; job.directoryStatus = 'COMPLETE'; job.coverage = history.coverage; job.endReason = history.endReason;
      job.status = 'AWAITING_SELECTION';
      job.directoryKey = randomUUID();
      // Let outstanding selection writes finish against their original draft.
      this.committing = true;
      await this.checkpointWrites.catch(() => {});
      this.checkStop();
      delete job.refreshBase;
      await this.checkpoint(catalog);
      committed = true;
      if (refreshBase) await this.removeRefresh(catalog);
      await this.writeIndex(catalog);
      canSaveAfterFetch = true;
      this.total = history.articles.length;
      this.update(`目录已取得：「${this.catalogLabel(job)}」共 ${this.total} 篇。请勾选文章，再点击“保存所选文章”。`);
    } catch (error) {
      await this.respectLimits(error);
      if (committed) {
        this.update('完整目录已保存，索引写入失败。可用“重建索引”重新生成。');
        return;
      }
      if (refreshBase && catalog) catalog.job.refreshBase = refreshBase;
      const needsConnection = !this.stopping && catalog?.job.scope.type === 'history'
        && !catalog.job.pages.length && ['AUTH_REQUIRED', 'CACHE_ROOT_MISSING'].includes(error.code);
      if (needsConnection) {
        this.historyConnection = {
          account: catalog.job.account, source: catalog.job.source, root: catalog.root,
          autoRetry: !automatic, expiresAt: Date.now() + 10 * 60 * 1000,
        };
        this.update(`尚未连接「${catalog.job.account.nickname}」。请按下方提示在电脑微信中打开该公众号主页。${automatic ? '自动重试仍未连接，可使用备用主页链接后重新检测。' : '返回 Obsidian 后会自动重试一次。'}`);
      } else this.update(this.friendlyError(error));
      if (catalog && !needsConnection) {
        catalog.job.status = ['CANCELLED', 'PAGE_LIMIT'].includes(error.code) ? 'PAUSED' : 'INCOMPLETE'; catalog.job.error = { code: error.code || 'LOCAL_ERROR' };
        catalog.job.endpointExhausted = false; catalog.job.directoryStatus = catalog.job.status;
        catalog.job.directoryError = catalog.job.error;
        delete catalog.job.coverage; delete catalog.job.endReason;
        if (catalog.job.scope.type === 'album') catalog.job.scope.countVerified = false;
        try {
          if (catalog.job.articles.length) {
            await this.setCatalog(catalog.job, catalog.base, catalog.manifest);
            this.captureSelection(this.catalog);
            await this.checkpoint(catalog); await this.writeIndex(catalog);
            canSaveAfterFetch = !refreshBase && error.code === 'CANCELLED';
            this.update(`${error.code === 'CANCELLED' ? '已停止拉取' : this.friendlyError(error)} 已保留 ${catalog.job.articles.length} 篇部分目录，可勾选保存；目录尚未拉完。`);
          } else if (!prior && !previous) await this.checkpoint(catalog);
        } catch { this.update('目录已保留在当前面板，但记录写入失败。请检查笔记库是否可写。'); }
      }
      if (!catalog?.job.articles.length || refreshBase) {
        const edited = this.catalog?.selectionEdited;
        const checked = edited ? new Set([...this.selected, ...this.catalog.pendingSelection]) : null;
        this.total = 0;
        if (previous) {
          this.catalog = previous.catalog; this.selected = previous.selected;
          this.savedIds = previous.savedIds; this.catalogArticleIds = previous.articleIds;
        } else if (refreshBase && prior && (prior.source === this.settings.articleUrl || catalog.job.articles.length)) {
          try {
            await taskSource(prior, catalog.manifest.slice(catalog.base.length + 1));
            prior.source = catalog.job.source;
            await this.setCatalog(prior, catalog.base, catalog.manifest, true);
            this.settings.lastCatalog = catalog.manifest;
            this.settings.lastIndex = this.lastIndex = this.indexPath(this.catalog);
            await this.saveSettings();
          } catch { this.clearCatalog(); }
        } else this.clearCatalog();
        if (refreshBase && catalog?.job.articles.length) {
          if (this.catalog) {
            this.catalog.canResumeRefresh = Boolean(resumePoint(catalog.job));
            const account = catalog.job.account;
            // Do not present a legacy, unverified baseline as a verified scan
            // if it too lacks the known entry point.
            if (error.code === 'KNOWN_ARTICLE_MISSING' && prior.source === catalog.job.source
              && !prior.articles.some(a => a.id === account.seedId || a.url === prior.source)) {
              this.catalog.job.seedArticleFound = false;
              this.catalog.job.endpointExhausted = false;
              this.catalog.job.directoryStatus = 'INCOMPLETE';
            }
          }
          if (this.catalog && checked) {
            this.selected = new Set([...checked].filter(id => this.catalogArticleIds.has(id)));
            this.catalog.pendingSelection = new Set([...checked].filter(id => !this.catalogArticleIds.has(id)));
            this.captureSelection(this.catalog);
            try { await this.checkpoint(this.catalog); }
            catch { new Notice('未能保存新的勾选，原目录仍可用。'); }
          }
          const reason = error.code === 'CANCELLED' ? '已停止刷新。' : this.friendlyError(error);
          this.update(`${reason} 原目录及索引已保留。${resumePoint(catalog.job) ? '稍后可继续刷新。' : '可从头刷新。'}`);
        }
      }
    } finally {
      const queued = this.saveAfterFetch; this.saveAfterFetch = null;
      this.running = false; this.fetchingCatalog = false; this.committing = false;
      if (queued && canSaveAfterFetch && !this.unloading && this.catalog?.job === queued.job && this.catalogMatchesSettings()) {
        this.selected = new Set(queued.ids);
        await this.saveSelected();
      } else this.refreshViews();
    }
  }
  async removeRefresh(catalog) {
    const file = this.app.vault.getAbstractFileByPath(refreshPath(catalog.manifest));
    if (!file) return;
    try {
      const stage = JSON.parse(await this.app.vault.read(file));
      if (stage.refreshBase && stage.startedAt === catalog.job.startedAt && stage.account?.biz === catalog.job.account.biz) {
        await this.app.vault.delete(file);
      }
    } catch { new Notice('上一次刷新进度未能清理，新目录已保存。'); }
  }
  async checkIntegrity() {
    if (this.running || !this.catalogMatchesSettings()) return;
    const catalog = this.catalog;
    this.running = true; this.stopping = false; this.historyConnection = null;
    this.checkingFiles = true; this.transfer = null; this.completed = 0; this.total = 0;
    this.update('正在离线检查笔记、文章标识和本地图片…');
    try {
      await this.checkpointWrites.catch(() => {});
      let last = 0;
      const { results, saved, audit } = await inspectNotes(this, catalog, (processed, total) => {
        this.completed = processed; this.total = total;
        if (Date.now() - last > 150) {
          this.update(`正在离线检查：${processed}/${total}`, { log: false });
          last = Date.now();
        }
      });
      this.checkStop();
      catalog.resultsById = results;
      catalog.job.results = [...results.values()];
      catalog.audit = audit; catalog.version++;
      this.savedIds = saved;
      if (catalog.job.pendingNewIds) catalog.job.pendingNewIds = catalog.job.pendingNewIds.filter(id => !saved.has(id));
      this.update('检查完成。可筛选“完整性异常”查看详情，或重建本地索引。未改写笔记和附件。');
    } catch (error) {
      this.update(error.code === 'CANCELLED' ? '已停止检查，原有记录已保留。' : this.friendlyError(error));
    } finally {
      this.completed = 0; this.total = 0; this.running = false; this.checkingFiles = false; this.refreshViews();
    }
  }
  async rebuildIndex() {
    if (this.running || !this.catalogMatchesSettings() || !this.catalog.audit) return;
    const catalog = this.catalog;
    this.running = true; this.stopping = false; this.historyConnection = null;
    this.update('正在按检查结果重建归档索引…');
    try {
      const index = this.app.vault.getAbstractFileByPath(this.indexPath(catalog));
      if (index && !generatedIndex(await this.app.vault.read(index))) {
        throw new ProbeError('FILE_CONFLICT', '索引路径已有其他内容，已保留原文件。请先移开该文件。');
      }
      this.checkStop();
      this.captureSelection(catalog);
      await this.checkpoint(catalog);
      await this.writeIndex(catalog);
      this.update('记录与索引已更新。所有文章、重复笔记和附件均已保留。');
    } catch (error) { this.update(this.friendlyError(error)); }
    finally { this.running = false; this.refreshViews(); }
  }
  async retryImages() {
    if (this.running || !this.catalogMatchesSettings() || !this.networkReady()) return;
    if (!this.settings.downloadImages) { new Notice('请先在设置中开启下载图片。'); return; }
    const catalog = this.catalog;
    const { base, job, resultsById } = catalog;
    const articles = retryQueue(job.articles, job.retryImageFrom, article => {
      const result = resultsById.get(article.id);
      return needsImages(result) && !result.duplicateFiles?.length && !result.readError;
    });
    if (!articles.length) {
      delete job.retryImageFrom;
      this.update('没有可安全补图的笔记，请先处理重复笔记或读取异常。'); return;
    }
    this.historyConnection = null; this.running = true; this.stopping = false;
    this.completed = 0; this.total = articles.length;
    catalog.audit = null;
    this.startTransfer(articles.length, '张');
    this.update(`正在检查 ${articles.length} 篇笔记中的失败图片…`);
    let skipped = 0, remaining = 0;
    const flush = async () => {
      this.captureSelection(catalog);
      job.results = [...resultsById.values()];
      await this.checkpoint(catalog);
    };
    try {
      const images = this.createImages(), lookup = {}, batch = this.newBatch();
      let http;
      let lastWrite = Date.now(), lastUpdate = lastWrite;
      for (const article of articles) {
        job.retryImageFrom = article.id;
        this.checkStop();
        const result = resultsById.get(article.id);
        try {
          const name = await this.findExistingArticle(base, article, true, lookup);
          if (!name) throw new ProbeError('FILE_MISSING', '未找到原笔记。');
          const file = this.app.vault.getAbstractFileByPath(`${base}/${name}`);
          const before = await this.app.vault.read(file);
          if (noteArticleId(before) !== article.id) throw new ProbeError('FILE_CONFLICT', '笔记来源已改变。');
          const missing = new Set(result.missingImages || []);
          const lost = localEmbeds(before).filter(ref => missing.has(ref.name) && !this.hasImage(base, ref.name));
          let originals;
          if (lost.length) {
            const html = await this.requestArticle(http ??= this.createHttp(), article, batch);
            this.checkStop();
            originals = await originalImages(html, article, job.account, () => this.stopping);
          }
          const patch = await repairImages(before, result, url => this.saveImage(base, images, url, batch),
            () => this.checkStop(), lost, originals);
          this.checkStop();
          if (patch.text !== before) {
            // Obsidian performs the comparison and replacement as one operation.
            await this.app.vault.process(file, text => {
              if (text !== before || file.path !== `${base}/${name}`) throw new ProbeError('FILE_CHANGED', '笔记已被修改。');
              return patch.text;
            });
          } else if (file.path !== `${base}/${name}` || await this.app.vault.read(file) !== before) {
            throw new ProbeError('FILE_CHANGED', '笔记已被修改。');
          }
          const inventory = imageInventory(patch.text, fileName => this.hasImage(base, fileName));
          const updated = { ...patch.result, file: name, ...inventory };
          resultsById.set(article.id, updated); catalog.version++;
          if (needsImages(updated)) remaining++;
        } catch (error) {
          if (stopBatch(error) || error.code === 'NETWORK_ERROR') throw error;
          skipped++;
        }
        this.transfer.downloaded = batch.downloaded;
        this.transfer.processed = ++this.completed;
        if (this.completed < this.total && (this.completed % CHECKPOINT_CHANGES === 0 || Date.now() - lastWrite >= CHECKPOINT_MS)) {
          await flush(); lastWrite = Date.now();
        }
        if (Date.now() - lastUpdate >= 150) {
          this.update(`已检查 ${this.completed}/${this.total} 篇，已补 ${this.transfer.downloaded} 张图片。`, { log: false });
          lastUpdate = Date.now();
        }
      }
      delete job.retryImageFrom;
      this.update(`补图完成，已补 ${this.transfer.downloaded} 张，${remaining} 篇仍有失败图片，${skipped} 篇因文件变化或读取异常跳过。`);
    } catch (error) {
      await this.respectLimits(error);
      this.update(error.code === 'CANCELLED' ? '已停止补图，可继续重试未完成的图片。' : this.friendlyError(error));
    } finally {
      this.finishTransfer();
      try { await flush(); await this.writeIndex(catalog); }
      catch { this.update('补图记录写入失败，请检查笔记库是否可写。'); }
      this.running = false; this.refreshViews();
    }
  }
  async saveSelected({ retryFailed = false } = {}) {
    if (this.running) {
      if (retryFailed) return;
      if (this.fetchingCatalog && !this.stopping && !this.committing && !this.catalog?.job.refreshBase && this.catalogMatchesSettings()) {
        const ids = this.catalog.job.articles.filter(article => this.selected.has(article.id)).map(article => article.id);
        if (!ids.length) { new Notice('请先勾选要保存的文章。'); return; }
        this.saveAfterFetch = { job: this.catalog.job, ids };
        this.stopping = true;
        this.update(`正在停止拉取，当前请求结束后保存已勾选的 ${ids.length} 篇文章。`);
      }
      return;
    }
    if (!this.networkReady()) return;
    if (!this.catalogMatchesSettings()) { new Notice('文章链接或保存文件夹已改变，请重新获取目录。'); return; }
    const catalog = this.catalog;
    const { job, base } = catalog;
    // Freeze the requested IDs: filtering or UI changes cannot broaden this download.
    const articles = retryFailed
      ? retryQueue(job.articles, job.retryArticleFrom, article => retryableArticle(catalog.resultsById.get(article.id)))
      : job.articles.filter(article => this.selected.has(article.id));
    if (!articles.length) {
      if (retryFailed) delete job.retryArticleFrom;
      new Notice(retryFailed ? '本批重试已结束，请核对剩余失败文章。' : '请先勾选要保存的文章。'); return;
    }
    this.historyConnection = null;
    this.running = true; this.stopping = false; this.completed = 0; this.total = articles.length;
    const downloadImages = this.settings.downloadImages;
    job.status = 'DOWNLOADING_SELECTION'; delete job.error;
    catalog.audit = null;
    this.startTransfer(articles.length, '篇');
    job.selection = { ids: retryFailed ? [...this.selected] : articles.map(article => article.id),
      startedAt: new Date().toISOString(), total: articles.length };
    let failures = 0; let unavailable = 0;
    const results = catalog.resultsById;
    const lookup = {};
    const flush = async () => {
      job.selection.ids = job.selection.ids.filter(id => this.selected.has(id));
      // The interrupted network request is retryable, but not a completed result.
      job.results = [...results.values()].filter(result => result.id !== job.interruptedId);
      if (job.pendingNewIds) job.pendingNewIds = job.pendingNewIds.filter(id => !this.savedIds.has(id));
      await this.checkpoint(catalog);
    };
    try {
      // Store the exact selection before starting. On restart, setCatalog reconciles
      // files written since the last checkpoint against their frontmatter IDs.
      await flush();
      this.update(retryFailed ? `正在重试 ${this.total} 篇失败文章…` : `准备保存勾选的 ${this.total} 篇文章…`);
      const http = this.createHttp();
      const images = this.createImages();
      const batch = this.newBatch();
      let dirty = 0, lastWrite = Date.now(), lastUpdate = lastWrite;
      for (const [i, article] of articles.entries()) {
        if (retryFailed) job.retryArticleFrom = article.id;
        this.checkStop();
        try {
          const result = await this.saveArticleFile({ article, account: job.account, base, http, images, downloadImages, lookup, batch });
          const previous = results.get(article.id);
          if (result.status === 'existing' && ['saved', 'existing'].includes(previous?.status)) {
            if (previous.file !== result.file) {
              // A local rename needs no recovery checkpoint. A fresh lookup
              // can recover the same path if the process exits before the flush.
              results.set(article.id, { ...previous, file: result.file });
            }
          } else {
            results.set(article.id, result);
            if (result.status === 'saved') dirty++;
          }
          this.completed++;
          if (result.status === 'saved') this.transfer.downloaded++;
          this.savedIds.add(article.id); this.selected.delete(article.id);
        } catch (error) {
          if (error.code === 'NETWORK_ERROR') {
            job.interruptedId = article.id;
            results.set(article.id, { id: article.id, status: 'failed', code: error.code });
          }
          if (stopBatch(error) || error.code === 'NETWORK_ERROR') throw error;
          // Completed errors remain visible under their own status. Keep the
          // unattempted articles selected for the next batch.
          // A file conflict is local and stays checked until the user resolves it.
          if (!retryFailed && error.code !== 'FILE_CONFLICT') this.selected.delete(article.id);
          if (error.code === 'ARTICLE_PRIVATE') unavailable++; else failures++;
          if (error.code === 'FILE_CONFLICT') {
            job.error = { code: error.code };
            this.update(error.message);
          }
          this.savedIds.delete(article.id);
          results.set(article.id, { id: article.id, status: error.code === 'ARTICLE_PRIVATE' ? 'unavailable' : 'failed', code: error.code || 'LOCAL_ERROR' });
          dirty++;
        }
        if (job.interruptedId === article.id) delete job.interruptedId;
        catalog.version++;
        this.transfer.processed = i + 1;
        if (i + 1 === articles.length) break;
        if (dirty >= CHECKPOINT_CHANGES || (dirty && Date.now() - lastWrite >= CHECKPOINT_MS)) {
          await flush();
          dirty = 0; lastWrite = Date.now();
        }
        if (Date.now() - lastUpdate >= 150) {
          this.update(`所选 ${this.total} 篇：已保存 ${this.completed} 篇，访问受限 ${unavailable} 篇，失败 ${failures} 篇。`, { log: false });
          lastUpdate = Date.now();
        }
        // A batch of cached reads can otherwise starve the Stop button.
        if ((i + 1) % 50 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (retryFailed) delete job.retryArticleFrom;
      job.status = failures ? 'PARTIAL_SELECTION' : unavailable ? 'SELECTED_ARTICLES_WITH_UNAVAILABLE' : 'SELECTED_ARTICLES_SAVED';
      job.unavailableCount = [...results.values()].filter(result => result.code === 'ARTICLE_PRIVATE').length;
      job.selection.finishedAt = new Date().toISOString();
      this.update(`${retryFailed ? '重试' : '所选文章处理'}完成：已保存 ${this.completed}/${this.total} 篇，访问受限 ${unavailable} 篇，失败 ${failures} 篇。`);
      new Notice(`所选文章已保存：${this.completed}/${this.total} 篇`);
    } catch (error) {
      await this.respectLimits(error);
      job.status = ['CANCELLED', 'BATCH_LIMIT'].includes(error.code) ? 'PAUSED' : 'INCOMPLETE'; job.error = { code: error.code || 'LOCAL_ERROR' };
      this.update(this.friendlyError(error));
    } finally {
      this.finishTransfer();
      try {
        Object.assign(job.selection, { saved: this.completed, unavailable, failed: failures });
        await flush();
        catalog.version++;
        await this.writeIndex(catalog);
      } catch { this.update('文章处理已停止，但进度文件写入失败。请检查笔记库是否可写后重试。'); }
      this.running = false; this.refreshViews();
    }
  }
}

class ArchiveView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; }
  getViewType() { return VIEW; }
  getDisplayText() { return '微信公众号归档'; }
  getIcon() { return ICON; }
  async onOpen() {
    const content = this.contentEl; content.empty(); content.addClass('wechat-history-view');
    const ownerWindow = content.ownerDocument.defaultView;
    if (ownerWindow) this.registerDomEvent(ownerWindow, 'focus', () => this.plugin.retryHistoryConnection(true));
    content.createEl('h2', { text: '微信公众号归档' });
    const tasks = content.createDiv({ cls: 'wechat-tasks' });
    tasks.createSpan({ text: '本地任务' });
    this.tasks = tasks.createEl('select', { attr: { 'aria-label': '切换本地归档任务' } });
    this.tasks.onchange = async () => {
      if (this.tasks.value) await this.plugin.switchTask(this.tasks.value);
      this.refreshTasks();
    };
    this.rescan = tasks.createEl('button', { text: '刷新列表', attr: { title: '重新查找保存文件夹中的本地任务，不联网' } });
    this.rescan.onclick = () => this.refreshTasks();
    new Setting(content).setName('公众号文章或合集链接').addText(text => {
      this.urlInput = text;
      text.setPlaceholder('https://mp.weixin.qq.com/…').setValue(this.plugin.settings.articleUrl)
        .onChange(async value => {
          this.plugin.settings.articleUrl = value;
          if (this.plugin.catalog && !this.plugin.catalogMatchesSettings()) {
            this.plugin.clearCatalog(); this.plugin.update('文章链接已更改，请重新获取目录。');
          }
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        });
    });
    const actions = content.createDiv({ cls: 'wechat-actions' });
    this.singleButton = actions.createEl('button', { text: '保存单篇文章', cls: 'mod-cta', attr: { title: '只保存此链接指向的文章，不获取历史目录' } });
    this.singleButton.onclick = () => this.plugin.saveSingleArticle();
    this.openSingleButton = actions.createEl('button', { text: '打开刚保存文章' });
    this.openSingleButton.onclick = async () => {
      if (this.plugin.lastSingleFile) await this.app.workspace.openLinkText(this.plugin.lastSingleFile, '', true);
    };
    this.startButton = actions.createEl('button', { text: '1. 获取文章目录' }); this.startButton.onclick = () => this.plugin.fetchCatalog();
    this.checkButton = actions.createEl('button', { text: '检查新增', cls: 'mod-cta',
      attr: { title: '从最新一页开始，遇到整页已知文章后停止。不会自动保存正文。' } });
    this.checkButton.onclick = () => this.plugin.checkUpdates();
    this.restart = actions.createEl('button', { text: '从头刷新', attr: { title: '放弃旧的刷新断点，从第一页重新核对' } });
    this.restart.onclick = () => this.plugin.fetchCatalog({ restart: true });
    this.stopButton = actions.createEl('button', { text: '停止' }); this.stopButton.onclick = () => this.plugin.stopTask();
    const open = actions.createEl('button', { text: '打开归档索引' }); open.onclick = async () => {
      if (this.plugin.lastIndex) await this.app.workspace.openLinkText(this.plugin.lastIndex, '', true);
      else new Notice('取得目录后可打开索引。');
    };
    this.statusEl = content.createDiv({ cls: 'wechat-status' });
    this.connectionHelp = content.createDiv({ cls: 'wechat-connection-help', attr: { 'aria-label': '连接电脑微信' } });
    this.connectionTitle = this.connectionHelp.createEl('h3');
    this.connectionHelp.createEl('p', { text: '在已登录的电脑微信中找到这个公众号，进入可向下翻动的历史文章页；也可尝试从文章顶部的公众号名称进入。若仍无法连接，使用下方备用主页链接在微信内打开。若微信提示操作频繁，请稍后再打开主页。' });
    this.connectionHint = this.connectionHelp.createEl('p', { cls: 'wechat-caveat' });
    const connectionActions = this.connectionHelp.createDiv({ cls: 'wechat-actions' });
    this.retryConnection = connectionActions.createEl('button', { text: '重新检测连接', cls: 'mod-cta' });
    this.retryConnection.onclick = () => this.plugin.retryHistoryConnection();
    this.copy = connectionActions.createEl('button', { text: '复制备用主页链接' }); this.copy.onclick = () => this.plugin.homepageLink();
    this.cancelConnection = connectionActions.createEl('button', { text: '取消等待' });
    this.cancelConnection.onclick = () => this.plugin.cancelHistoryConnection();
    this.progress = content.createEl('progress');
    this.transferEl = content.createDiv({ cls: 'wechat-transfer' });
    this.catalogEl = content.createDiv({ cls: 'wechat-catalog' });
    const heading = this.catalogEl.createDiv({ cls: 'wechat-heading' });
    this.catalogTitle = heading.createEl('h3', { text: '2. 勾选文章' });
    this.inspect = heading.createEl('button', { text: '检查归档', attr: { title: '离线核对本地笔记、来源、重复和缺失附件，不下载或删除文件' } });
    this.inspect.onclick = () => this.plugin.checkIntegrity();
    this.rebuild = heading.createEl('button', { text: '重建索引', attr: { title: '根据检查结果更新本地记录，重新生成插件索引' } });
    this.rebuild.onclick = () => this.plugin.rebuildIndex();
    this.auditSummary = this.catalogEl.createDiv({ cls: 'wechat-audit', attr: { 'aria-live': 'polite' } });
    const stats = this.catalogEl.createDiv({ cls: 'wechat-stats' });
    this.metrics = {};
    this.metricStatus = { imageNotes: 'images', images: 'localImages' };
    for (const [key, label] of Object.entries({ saved: '已保存', pending: '未保存', failed: '保存失败', unavailable: '访问受限', imageNotes: '待补图', images: '本地图片' })) {
      const status = this.metricStatus[key] || key;
      const cell = stats.createEl('button', { attr: { type: 'button', title: '筛选' + (key === 'images' ? '含本地图片的文章，数字为图片数' : label + '的文章') } });
      cell.onclick = () => this.chooseStatus(this.statusFilter.value === status ? 'all' : status);
      this.metrics[key] = cell.createEl('strong');
      cell.createSpan({ text: label });
    }
    this.catalogProgress = this.catalogEl.createDiv({ cls: 'wechat-catalog-progress', attr: { 'aria-live': 'polite' } });
    this.retries = this.catalogEl.createDiv({ cls: 'wechat-actions wechat-retries' });
    this.retryFailed = this.retries.createEl('button', { attr: { title: '仅重试本任务的失败文章，不受筛选影响，跳过受限和文件冲突项' } });
    this.retryFailed.onclick = () => this.plugin.saveSelected({ retryFailed: true });
    this.retryImages = this.retries.createEl('button');
    this.retryImages.onclick = () => this.plugin.retryImages();
    const filters = this.catalogEl.createDiv({ cls: 'wechat-filters' });
    this.search = filters.createEl('input', { attr: { type: 'search', placeholder: '搜索文章标题', 'aria-label': '按标题搜索文章' } });
    this.statusFilter = filters.createEl('select', { attr: { 'aria-label': '按归档状态筛选文章' } });
    for (const [value, text] of Object.entries(statusLabels)) this.statusFilter.createEl('option', { text, attr: { value } });
    this.statusFilter.onchange = () => this.refreshCatalog();
    const dates = filters.createDiv({ cls: 'wechat-dates' });
    const dateInput = label => {
      const wrapper = dates.createEl('label');
      wrapper.createSpan({ text: label });
      return wrapper.createEl('input', { attr: { type: 'date', 'aria-label': label + '（北京时间）' } });
    };
    this.from = dateInput('从'); this.to = dateInput('至');
    for (const input of [this.search, this.from, this.to]) input.oninput = () => this.refreshCatalog();
    this.reset = dates.createEl('button', { text: '重置筛选' });
    this.reset.onclick = () => { this.resetFilters(); this.refreshCatalog(); };
    this.filterHint = this.catalogEl.createDiv({ cls: 'wechat-caveat' });
    const selectionActions = this.catalogEl.createDiv({ cls: 'wechat-actions' });
    this.newOnly = selectionActions.createEl('button');
    this.newOnly.onclick = () => { this.onlyNew = !this.onlyNew; this.refreshCatalog(); };
    this.selectAll = selectionActions.createEl('button', { text: '全选当前结果' });
    this.selectAll.onclick = () => this.selectVisible(false);
    this.selectUnsaved = selectionActions.createEl('button', { text: '勾选当前未保存' });
    this.selectUnsaved.onclick = () => this.selectVisible(true);
    this.clearSelection = selectionActions.createEl('button', { text: '清空全部勾选' });
    this.clearSelection.onclick = () => {
      if (!this.plugin.canSelectArticles() || !this.plugin.catalog) return;
      this.plugin.selected.clear();
      this.plugin.catalog.pendingSelection.clear();
      delete this.plugin.catalog.job.pendingSelectionIds;
      return this.plugin.selectionChanged();
    };
    this.selectionSummary = this.catalogEl.createDiv({ cls: 'wechat-selection-summary', attr: { 'aria-live': 'polite' } });
    this.articleList = this.catalogEl.createDiv({ cls: 'wechat-article-list', attr: { role: 'group', 'aria-label': '可选择的文章目录' } });
    this.list = new ArticleList(this, this.articleList);
    const saveActions = this.catalogEl.createDiv({ cls: 'wechat-actions' });
    this.saveButton = saveActions.createEl('button', { text: '保存所选文章', cls: 'mod-cta' });
    this.saveButton.onclick = () => this.plugin.saveSelected();
    content.createEl('p', { cls: 'wechat-caveat', text: '每批最多 20 页目录、30 篇新正文或 150 次图片请求。达到上限后请稍后手动继续。出现验证或限流时会停止，实际限制以微信提示为准。' });
    this.logEl = content.createDiv({ cls: 'wechat-log' }); this.refresh();
  }
  refreshTasks() {
    this.tasks.empty();
    let tasks;
    try { tasks = this.plugin.localTasks(); } catch { tasks = []; }
    this.tasks.createEl('option', { text: tasks.length ? '选择公众号或合集…' : '暂无本地任务，请粘贴链接开始', attr: { value: '' } });
    for (const task of tasks) {
      const option = this.tasks.createEl('option', { text: task.label, attr: { value: task.path } });
      if (task.path === this.plugin.catalog?.manifest) option.selected = true;
    }
    this.taskRoot = this.plugin.settings.outputFolder;
    this.taskManifest = this.plugin.catalog?.manifest;
    this.taskIndex = this.plugin.lastIndex;
    this.tasks.disabled = this.plugin.running || !tasks.length;
  }
  refreshTransfer() {
    if (!this.transferEl) return;
    this.transferEl.setText(transferLabel(this.plugin.transfer));
    this.transferEl.hidden = !this.plugin.transfer;
    this.progress.hidden = !this.plugin.total && !this.plugin.fetchingCatalog;
    this.progress.max = this.plugin.total || 1;
    if (this.plugin.fetchingCatalog) this.progress.removeAttribute('value');
    else this.progress.value = this.plugin.transfer?.processed ?? this.plugin.completed;
  }
  chooseStatus(status) {
    const option = [...this.statusFilter.options].find(item => item.value === status);
    if (option) option.selected = true;
    this.refreshCatalog();
  }
  resetFilters() {
    this.search.value = ''; this.from.value = ''; this.to.value = ''; this.onlyNew = false;
    this.statusFilter.options[0].selected = true;
  }
  visibleArticles() {
    const catalog = this.plugin.catalog;
    if (!catalog) return [];
    const status = this.statusFilter.value || 'all';
    const filters = JSON.stringify([this.search.value, this.from.value, this.to.value, this.onlyNew, status]);
    const changed = this.renderedQuery !== filters;
    if (changed || this.renderedCatalog !== catalog || this.renderedVersion !== catalog.version
      || (status === 'selected' && this.selectedVersion !== catalog.selectionVersionUI)) {
      this.renderedCatalog = catalog;
      this.renderedVersion = catalog.version;
      this.selectedVersion = catalog.selectionVersionUI;
      this.renderedQuery = filters;
      this.resetScroll ||= changed;
      this.filtered = filterArticles(catalog.job.articles, { query: this.search.value, from: this.from.value,
        to: this.to.value, newIds: this.onlyNew ? this.newIds : null, status, results: catalog.resultsById,
        recent: this.recentIds, selected: this.plugin.selected });
      this.matchIds = this.filtered === catalog.job.articles ? null : new Set(this.filtered.map(a => a.id));
      this.canSelectUnsaved = this.filtered.some(article => !this.plugin.savedIds.has(article.id)
        && !['ARTICLE_PRIVATE', 'FILE_CONFLICT'].includes(catalog.resultsById.get(article.id)?.code));
    }
    return this.filtered;
  }
  selectVisible(unsavedOnly) {
    if (!this.plugin.canSelectArticles()) return;
    for (const article of this.visibleArticles()) {
      const result = this.plugin.catalog.resultsById.get(article.id);
      if (!unsavedOnly || (!this.plugin.savedIds.has(article.id) && !['ARTICLE_PRIVATE', 'FILE_CONFLICT'].includes(result?.code))) {
        this.plugin.selected.add(article.id);
      }
    }
    return this.plugin.selectionChanged();
  }
  refreshCatalog() {
    const job = this.plugin.catalog?.job;
    this.catalogEl.hidden = !job;
    if (!job) {
      this.renderedCatalog = null; this.metricsCatalog = null; this.filtered = []; this.matchIds = null;
      this.list.setItems([], true);
      return;
    }
    const catalog = this.plugin.catalog;
    if (this.filterTask !== catalog.manifest) {
      this.filterTask = catalog.manifest; this.resetFilters(); this.resetScroll = true;
    }
    if (this.increment !== job.lastIncrement) {
      this.increment = job.lastIncrement;
      this.recentIds = new Set(job.lastIncrement?.ids || []);
      this.onlyNew = false;
    }
    if (this.pendingNew !== job.pendingNewIds) {
      this.pendingNew = job.pendingNewIds;
      this.newIds = new Set(job.pendingNewIds || []);
      if (!this.newIds.size) this.onlyNew = false;
    }
    if (this.metricsCatalog !== catalog || this.metricsVersion !== catalog.version) {
      this.stats = catalogStats(job.articles, catalog.resultsById);
      this.metricsCatalog = catalog; this.metricsVersion = catalog.version;
    }
    const stats = this.stats;
    const selectable = this.plugin.canSelectArticles();
    for (const [key, el] of Object.entries(this.metrics)) {
      el.setText(String(stats[key]));
      el.parentElement.disabled = !selectable;
      el.parentElement.setAttribute('aria-pressed', String(this.statusFilter.value === (this.metricStatus[key] || key)));
    }
    this.inspect.disabled = this.plugin.running;
    this.rebuild.hidden = !catalog.audit;
    this.rebuild.disabled = this.plugin.running;
    this.auditSummary.hidden = !catalog.audit;
    this.auditSummary.setText(catalog.audit?.message || '');
    this.retries.hidden = !stats.retryable && !stats.imageNotes;
    this.retryFailed.setText(`重试失败文章（${stats.retryable}）`);
    this.retryFailed.disabled = this.plugin.running || !stats.retryable;
    this.retryImages.setText(`补齐图片（${stats.imageNotes} 篇）`);
    this.retryImages.disabled = this.plugin.running || !stats.imageNotes || !this.plugin.settings.downloadImages;
    this.retryImages.title = this.plugin.settings.downloadImages ? '补齐失败图片。缺失本地附件时会读取原文核对，跳过重复笔记，不受筛选影响' : '请先在设置中开启下载图片';
    this.catalogTitle.setText(`${this.plugin.catalogLabel(job)} · ${job.articles.length} 篇`);
    this.catalogProgress.setText(this.plugin.fetchingCatalog
      ? this.plugin.stopping ? `正在停止 · 已取得 ${job.articles.length} 篇，当前请求结束后保留目录和勾选。`
        : `正在拉取 · 已取得 ${job.articles.length} 篇，目录尚未完整。可先勾选，随时停止拉取并保存。`
      : job.scope?.type === 'single' ? '单篇归档记录 · 仅列出手动提交过的文章。'
      : job.lastIncrement ? `最近检查新增 ${job.lastIncrement.ids.length} 篇 · 累计待存新增 ${this.newIds?.size || 0} 篇。`
      : job.endpointExhausted ? `目录已遍历 · ${job.articles.length} 篇（仅当前可访问的内容）。${this.newIds?.size ? '累计待存新增 ' + this.newIds.size + ' 篇。' : ''}`
        : `部分目录 · 已取得 ${job.articles.length} 篇，尚未拉完。可勾选保存，或重新拉取目录。`);
    this.newOnly.hidden = !this.newIds?.size;
    this.newOnly.disabled = !selectable;
    this.newOnly.setText(this.onlyNew ? '显示全部文章' : `只看新增（${this.newIds?.size || 0}）`);
    this.newOnly.setAttribute('aria-pressed', String(Boolean(this.onlyNew)));
    for (const control of [this.from, this.to, this.reset, this.statusFilter]) control.disabled = !selectable;
    const invalid = this.from.value && this.to.value && this.from.value > this.to.value;
    this.filterHint.setText(invalid ? '开始日期不能晚于结束日期。'
      : '日期按北京时间计算，包含起止当天。筛选不会取消勾选，重试按钮作用于整个任务。');
    const visible = this.visibleArticles();
    this.list.setItems(visible, this.resetScroll);
    this.resetScroll = false;
    const pending = catalog.pendingSelection.size;
    let hidden = 0;
    if (this.matchIds) for (const id of this.plugin.selected) if (!this.matchIds.has(id)) hidden++;
    this.selectionSummary.setText(`目录共 ${job.articles.length} 篇 · 当前显示 ${visible.length} 篇 · 已勾选 ${this.plugin.selected.size} 篇`
      + (hidden ? `（其中 ${hidden} 篇在筛选范围外）` : '') + (pending ? ` · 等待目录匹配 ${pending} 篇` : ''));
    this.saveButton.setText(`${this.plugin.fetchingCatalog ? '停止拉取并保存所选' : '保存所选文章'}（${this.plugin.selected.size}）`);
    if (job.refreshBase) this.saveButton.setText('完整刷新结束后可保存');
    this.saveButton.disabled = !selectable || Boolean(job.refreshBase) || !this.plugin.selected.size || !this.plugin.catalogMatchesSettings();
    this.selectAll.disabled = !selectable || !visible.length;
    this.selectUnsaved.disabled = !selectable || !this.canSelectUnsaved;
    this.clearSelection.disabled = !selectable || (!this.plugin.selected.size && !pending);
    this.search.disabled = !selectable;
  }
  refresh() {
    if (!this.statusEl) return;
    this.statusEl.setText(this.plugin.status);
    this.startButton.disabled = this.plugin.running; this.copy.disabled = this.plugin.running; this.stopButton.disabled = !this.plugin.running;
    if (this.taskRoot !== this.plugin.settings.outputFolder || this.taskManifest !== this.plugin.catalog?.manifest
      || this.taskIndex !== this.plugin.lastIndex) this.refreshTasks();
    this.tasks.disabled = this.plugin.running || this.tasks.children.length < 2;
    this.rescan.disabled = this.plugin.running;
    const job = this.plugin.catalog?.job;
    const continuing = job && !this.plugin.running && (this.plugin.catalog.canResumeRefresh || resumePoint(job));
    this.startButton.setText(continuing ? '继续刷新' : !job || job.scope?.type === 'single' ? '获取文章目录'
      : canCheckUpdates(job) ? '完整刷新' : '刷新文章目录');
    this.restart.hidden = !continuing;
    this.restart.disabled = this.plugin.running;
    this.checkButton.hidden = !canCheckUpdates(job);
    this.checkButton.disabled = this.plugin.running || !this.plugin.catalogMatchesSettings();
    let album = false;
    try { album = catalogSource(this.plugin.settings.articleUrl).type === 'album'; } catch {}
    this.singleButton.disabled = this.plugin.running || album;
    this.openSingleButton.hidden = !this.plugin.lastSingleFile;
    this.openSingleButton.disabled = this.plugin.running;
    const connection = this.plugin.historyConnection;
    this.connectionHelp.hidden = !connection;
    if (connection) {
      this.connectionTitle.setText(`连接「${connection.account.nickname || connection.account.biz}」`);
      this.connectionHint.setText(connection.autoRetry
        ? '打开后向下翻动几屏，再返回 Obsidian；10 分钟内返回会自动重试一次。也可点击“重新检测连接”。'
        : '打开主页后点击“重新检测连接”。本次自动重试已结束，不会反复扫描或发送请求。');
    }
    this.retryConnection.disabled = this.plugin.running;
    this.cancelConnection.disabled = this.plugin.running;
    this.urlInput.setDisabled(this.plugin.running);
    this.refreshTransfer();
    this.logEl.empty(); for (const line of this.plugin.logs) this.logEl.createEl('p', { text: line });
    this.refreshCatalog();
  }
}

class ArchiveSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl).setName('保存文件夹').setDesc('位于当前笔记库内，每个公众号建立一个子文件夹。').addText(text => text.setDisabled(this.plugin.running).setValue(this.plugin.settings.outputFolder).onChange(async value => {
      try {
        if (this.plugin.running) return;
        this.plugin.settings.outputFolder = folderSetting(value);
        if (this.plugin.catalog && !this.plugin.catalogMatchesSettings()) { this.plugin.clearCatalog(); this.plugin.update('保存文件夹已更改，请重新获取目录。'); }
        await this.plugin.saveSettings();
        this.plugin.refreshViews();
      } catch {}
    }));
    new Setting(this.containerEl).setName('下载图片').setDesc('图片保存在文章旁边的“附件”文件夹，失败时保留原图链接。').addToggle(toggle => toggle.setValue(this.plugin.settings.downloadImages).onChange(async value => {
      this.plugin.settings.downloadImages = value;
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    }));
  }
}
