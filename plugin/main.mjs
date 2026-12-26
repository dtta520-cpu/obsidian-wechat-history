import { Plugin, ItemView, PluginSettingTab, Setting, Notice, normalizePath, Platform, addIcon, setIcon, getFrontMatterInfo, parseYaml } from 'obsidian';
import { WechatHttp, HistoryProvider, ProbeError, parseArticle, historyHome, enumerateHistory, fingerprint } from '../src/core.mjs';
import { discoverCaches, scanCaches } from '../src/cache.mjs';
import { inspectTargetCache } from '../src/chromium-cache.mjs';
import { ImageClient, formatArticle, noteName, safeName } from '../src/article-format.mjs';
import { nativeFetch } from '../src/node-fetch.mjs';
import { archiveIndex } from '../src/archive-index.mjs';
import { localDate, filterArticles, canCheckUpdates, recentArticles, catalogStats, needsImages,
  resultMap, retryableArticle, taskSource, transferLabel } from '../src/catalog-tools.mjs';
import { repairImages } from '../src/retry-images.mjs';
import { catalogSource, AlbumProvider, enumerateAlbum } from '../src/album.mjs';
import { singleArticle } from '../src/single-article.mjs';

const VIEW = 'wechat-history-archive-view';
const ICON = 'wechat-history-archive';
const ICON_SVG = '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M82 43V25a11 11 0 0 0-11-11H25a11 11 0 0 0-11 11v37a11 11 0 0 0 11 11h3v13l18-13h10"/><path d="M29 32h33M29 47h20M75 56v30m-10-10 10 10 10-10"/></g>';
const DEFAULTS = { articleUrl: '', outputFolder: '公众号归档', downloadImages: true };
const NOTE_SUFFIX = /\[[0-9a-f]{10}\]\.md$/;
const CHECKPOINT_CHANGES = 50;
const CHECKPOINT_MS = 30_000;
const LEDGER = /^(?:单篇|合集-\d+-)?归档记录\.json$/;

function noteArticleId(text) {
  const { exists, frontmatter } = getFrontMatterInfo(text);
  // Also accept a legacy one-line ID record, never a match buried in the body.
  if (!exists && !/^article_id:[ \t]+[^\r\n]+$/.test(text.trim())) return null;
  try { return parseYaml(exists ? frontmatter : text)?.article_id; }
  catch { return null; }
}

function indexNotes(files) {
  const bySuffix = new Map();
  for (const file of files) {
    const suffix = file.path.match(NOTE_SUFFIX)?.[0];
    if (!suffix) continue;
    if (!bySuffix.has(suffix)) bySuffix.set(suffix, []);
    bySuffix.get(suffix).push(file.path);
  }
  return bySuffix;
}

function settingsForStorage(settings) {
  let articleUrl = '';
  try { articleUrl = catalogSource(settings.articleUrl).source; } catch {}
  const saved = { articleUrl, outputFolder: settings.outputFolder, downloadImages: settings.downloadImages };
  for (const key of ['lastIndex', 'lastCatalog']) {
    if (typeof settings[key] === 'string') saved[key] = settings[key];
  }
  return saved;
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
  createHttp() { return new WechatHttp({ fetchImpl: nativeFetch }); }
  createImages() { return new ImageClient(nativeFetch); }
  accountFiles(base) {
    return this.app.vault.getAbstractFileByPath(base)?.children || [];
  }
  async findExistingArticle(base, article, strict = true, lookup = {}) {
    const filename = noteName(article);
    const expected = this.app.vault.getAbstractFileByPath(`${base}/${filename}`);
    if (expected) {
      if (noteArticleId(await this.app.vault.read(expected)) === article.id) return filename;
      if (strict) throw new ProbeError('FILE_CONFLICT', `文件「${filename}」来源不符，已保留原文件。`);
    }
    // Only scan the folder when the title/date changed or the note is missing.
    lookup.bySuffix ??= indexNotes(this.accountFiles(base));
    const suffix = filename.match(NOTE_SUFFIX)?.[0];
    for (const path of lookup.bySuffix.get(suffix) || []) {
      if (path === expected?.path) continue;
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file && noteArticleId(await this.app.vault.read(file)) === article.id) return path.slice(base.length + 1);
    }
    return null;
  }
  async saveImage(base, images, url) {
    this.checkStop();
    const image = await images.get(url); this.checkStop();
    const name = `${fingerprint(url).slice(0, 24)}.${image.extension}`;
    const destination = `${base}/附件/${name}`;
    await this.ensureFolder(`${base}/附件`);
    if (!this.app.vault.getAbstractFileByPath(destination)) {
      await this.app.vault.createBinary(destination, image.data.buffer.slice(image.data.byteOffset, image.data.byteOffset + image.data.byteLength));
    }
    return `附件/${name}`;
  }
  async saveArticleFile({ article, account, base, http, images, downloadImages, html, lookup }) {
    this.checkStop();
    const existing = await this.findExistingArticle(base, article, true, lookup);
    if (existing) return { id: article.id, status: 'existing', file: existing };
    const body = html ?? (await http.get(article.url)).body;
    this.checkStop();
    const formatted = await formatArticle({ html: body, article, account, stop: () => this.stopping,
      saveImage: downloadImages ? url => this.saveImage(base, images, url) : undefined,
    });
    const filename = noteName(article);
    this.checkStop(); await this.app.vault.create(`${base}/${filename}`, formatted.markdown);
    return { id: article.id, file: filename, status: 'saved', imagesSaved: formatted.imagesSaved,
      ...(formatted.failedImageIds.length ? { failedImageIds: formatted.failedImageIds } : {}), warnings: formatted.warnings };
  }
  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
      if (leaf.view instanceof ArchiveView) leaf.view.refresh();
    }
  }
  clearCatalog() {
    this.transfer = null; this.total = 0; this.completed = 0;
    this.catalog = null; this.selected.clear(); this.savedIds.clear(); this.catalogArticleIds.clear(); this.refreshViews();
  }
  canSelectArticles() { return !this.running || (this.fetchingCatalog && !this.stopping); }
  async selectionChanged() {
    if (!this.canSelectArticles() || !this.catalog) return;
    const catalog = this.catalog;
    catalog.job.selection = { ids: [...this.selected] };
    this.refreshViews();
    try { await this.checkpoint(catalog); }
    catch { this.update('勾选已保留在当前面板，但记录写入失败，请检查笔记库是否可写。'); }
  }
  stopTask() {
    this.saveAfterFetch = null; this.stopping = true; this.historyConnection = null;
    this.update(this.checkingUpdates ? '正在停止检查，旧目录将保留。' : this.fetchingCatalog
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
  async setCatalog(job, base, manifest, restoreSelection = false) {
    const sameJob = this.catalog?.job === job;
    const knownIds = sameJob ? this.catalogArticleIds : new Set();
    if (!sameJob) {
      this.catalog = { job, base, manifest, root: base.slice(0, base.lastIndexOf('/')),
        lookup: {}, pendingSelection: new Set(job.pendingSelectionIds || []) };
      this.savedIds = new Set();
      this.selected = new Set();
    }
    // IDs from later pages stay separate from the currently selectable articles.
    const pending = this.catalog.pendingSelection;
    if (!sameJob && restoreSelection) {
      for (const id of job.selection?.ids || []) pending.add(id);
    }
    const results = resultMap(job);
    this.catalog.resultsById = results;
    for (const article of job.articles) {
      if (knownIds.has(article.id)) continue;
      const filename = await this.findExistingArticle(base, article, false, this.catalog.lookup);
      const wasSelected = pending.delete(article.id);
      const prior = results.get(article.id);
      if (!filename) {
        if (wasSelected) this.selected.add(article.id);
        if (['saved', 'existing'].includes(prior?.status)) results.set(article.id, { ...prior, status: 'missing' });
        continue;
      }
      this.savedIds.add(article.id);
      if (!['saved', 'existing'].includes(prior?.status)) results.set(article.id, { id: article.id, status: 'existing', file: filename });
      else results.set(article.id, { ...prior, file: filename });
    }
    this.catalogArticleIds = new Set(job.articles.map(article => article.id));
    job.results = [...results.values()];
    if (job.endpointExhausted) pending.clear();
    if (pending.size) job.pendingSelectionIds = [...pending];
    else delete job.pendingSelectionIds;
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
    this.update('正在读取本地任务…');
    try {
      await this.checkpointWrites.catch(() => {});
      if (!this.localTasks().some(task => task.path === manifest)) throw new ProbeError('INVALID_RECORD', '没有找到该任务，请刷新本地任务列表。');
      const base = folderSetting(manifest.slice(0, manifest.lastIndexOf('/')));
      const job = await this.readJob(manifest);
      const source = taskSource(job, manifest.slice(base.length + 1));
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
    } finally { this.running = false; this.refreshViews(); }
  }
  async restoreCatalog() {
    const manifest = this.settings.lastCatalog || this.lastIndex.replace(/公众号归档索引\.md$/, '归档记录.json');
    if (!manifest || !manifest.includes('/') || !LEDGER.test(manifest.split('/').at(-1))) return;
    try {
      const base = folderSetting(manifest.slice(0, manifest.lastIndexOf('/')));
      const existing = this.app.vault.getAbstractFileByPath(manifest);
      if (!existing) return;
      const job = JSON.parse(await this.app.vault.read(existing));
      job.source = taskSource(job, manifest.slice(base.length + 1));
      if (!job.endpointExhausted && !job.articles.length) return;
      if (job.source !== this.settings.articleUrl || base.slice(0, base.lastIndexOf('/')) !== folderSetting(this.settings.outputFolder)) return;
      if (job.seedArticleFound === false) job.endpointExhausted = false;
      if (!job.endpointExhausted) job.directoryStatus = job.directoryStatus === 'INCOMPLETE' ? 'INCOMPLETE' : 'PAUSED';
      await this.setCatalog(job, base, manifest, true);
      if (!this.catalogMatchesSettings()) { this.clearCatalog(); return; }
      const partial = job.scope?.type !== 'single' && !job.endpointExhausted;
      this.status = `已载入「${this.catalogLabel(job)}」的${partial ? '部分目录（尚未拉完）' : '本地目录'}，共 ${job.articles.length} 篇。可勾选保存${partial ? '，或重新拉取目录。' : '。'}`;
      this.refreshViews();
    } catch { this.clearCatalog(); }
  }
  articleState(article) {
    const result = this.catalog?.resultsById.get(article.id);
    if (this.savedIds.has(article.id)) return needsImages(result) ? '已保存，待补图' : '已保存';
    if (result?.code === 'ARTICLE_PRIVATE') return '访问受限';
    if (result?.code === 'FILE_CONFLICT') return '文件来源冲突，已跳过';
    return result?.status === 'failed' ? '保存失败，可重试' : '未保存';
  }
  checkpoint(catalog) {
    // Selection edits may arrive while a page is being saved. Serialize writes
    // so an older write cannot replace a newer catalog or selection snapshot.
    const write = async () => {
      catalog.job.updatedAt = new Date().toISOString();
      await this.writeText(catalog.manifest, JSON.stringify(catalog.job, null, 2));
    };
    this.checkpointWrites = this.checkpointWrites.catch(() => {}).then(write);
    return this.checkpointWrites;
  }
  catalogLabel(job) {
    if (job.scope?.type === 'single') return `${job.account.nickname} / 单篇归档`;
    return job.scope?.type === 'album' ? `${job.account.nickname} / ${job.scope.title}` : job.account.nickname;
  }
  async readJob(file) {
    const existing = this.app.vault.getAbstractFileByPath(file);
    if (!existing) return null;
    try { return JSON.parse(await this.app.vault.read(existing)); }
    catch { throw new ProbeError('INVALID_RECORD', '已有归档记录无法读取，请检查该文件后重试。'); }
  }
  indexPath(catalog) {
    const scope = catalog.job.scope;
    return scope?.type === 'album'
      ? `${catalog.base}/合集-${safeName(scope.title, 70)} [${scope.id}].md`
      : scope?.type === 'single' ? `${catalog.base}/单篇归档索引.md`
      : `${catalog.base}/公众号归档索引.md`;
  }
  async writeIndex(catalog) {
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
    if (this.running) return;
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
    } catch (error) { this.update(this.friendlyError(error)); }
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
      RATE_LIMITED: '微信暂时限制了请求，已停止采集。已保存的文章会保留，请稍后再试。',
      NETWORK_ERROR: '连接微信失败。请检查网络后再试，已保存的文章会保留。',
      VERIFICATION_REQUIRED: '微信要求完成验证。请先在微信中正常打开文章，完成验证后再试。',
      ALBUM_ACCESS_REQUIRED: '微信未允许读取该合集。请在微信中确认合集可以打开后重试。',
    };
    return messages[error?.code] || (error instanceof ProbeError ? error.message : '任务遇到本地错误，已保存的文章会保留。');
  }
  async saveSingleArticle() {
    if (this.running) return;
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
        const active = this.catalog.resultsById.get(article.id);
        if (result.status === 'saved' || !['saved', 'existing'].includes(active?.status)) {
          this.catalog.resultsById.set(article.id, job.results.at(-1));
        }
      }
      this.update(result.status === 'existing' ? `这篇文章已有笔记，已保留原文及修改：「${article.title}」。` : `已保存单篇文章：「${article.title}」。`);
      new Notice(result.status === 'existing' ? '文章已存在，保留已有笔记。' : '单篇文章已保存。');
    } catch (error) {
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
  historyResume(prior) {
    if (!prior || prior.endpointExhausted || prior.scope?.type === 'album' || !Array.isArray(prior.articles) || !prior.articles.length) return null;
    if (!Array.isArray(prior.pages) || !prior.pages.length) return null;
    const nextOffset = prior.pages.at(-1)?.nextOffset;
    if (!Number.isInteger(nextOffset) || nextOffset <= 0) return null;
    return { articles: prior.articles, pages: prior.pages, nextOffset };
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
    let fields; let firstPage;
    for (const candidate of candidates.slice(0, 5)) {
      this.checkStop();
      try {
        const trial = await provider.prepare(account.biz, candidate);
        const page = await provider.page(account.biz, trial, startOffset);
        if (page.articles.length || (resume && page.messageCount === 0 && page.canContinue === false)) { fields = trial; firstPage = page; break; }
      } catch (error) { if (error.code !== 'AUTH_REQUIRED') throw error; }
    }
    if (!fields) throw new ProbeError('AUTH_REQUIRED', '缓存会话未通过验证。');
    this.update(resume ? `已连接微信，正在从已取得的 ${resume.articles.length} 篇继续读取历史目录…` : '已连接微信，正在获取历史文章目录…');
    return enumerateHistory({ firstPage, maxPages: 2000, initialArticles: resume?.articles || [], initialPages: resume?.pages || [],
      fetchPage: async offset => { this.checkStop(); return provider.page(account.biz, fields, offset); }, onPage,
    });
  }
  async checkUpdates(automatic = false) {
    if (this.running || !this.catalogMatchesSettings() || !canCheckUpdates(this.catalog.job)) return;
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
        const file = await this.findExistingArticle(base, article, false, lookup);
        if (file) {
          savedIds.add(article.id);
          results.set(article.id, { id: article.id, status: 'existing', file });
        }
      }
      latest.results = [...results.values()];
      latest.selection = { ids: [...this.selected] };
      this.checkStop();
      const updated = { ...current, job: latest, resultsById: results, lookup };
      await this.checkpoint(updated);
      committed = true;
      this.catalog = updated; this.savedIds = savedIds; this.catalogArticleIds = articleIds;
      await this.writeIndex(updated);
      this.update(`增量检查完成，新增 ${latest.lastIncrement.ids.length} 篇，目录共 ${latest.articles.length} 篇。已有笔记和勾选已保留。`);
    } catch (error) {
      if (committed) this.update('增量目录已保存，但索引写入失败，请检查笔记库是否可写。');
      else if (!pages && !this.stopping && ['AUTH_REQUIRED', 'CACHE_ROOT_MISSING'].includes(error.code)) {
        this.historyConnection = { account: job.account, source: job.source, root, incremental: true,
          autoRetry: !automatic, expiresAt: Date.now() + 10 * 60 * 1000 };
        this.update('请在电脑微信中打开公众号主页后重新检查新增，旧目录已保留。');
      } else this.update(`${error.code === 'CANCELLED' ? '已停止检查。' : this.friendlyError(error)} 旧目录已保留。`);
    } finally {
      this.checkingUpdates = false; this.running = false; this.refreshViews();
    }
  }
  async fetchCatalog({ retryConnection = null, automatic = false } = {}) {
    if (this.running) return;
    if (!Platform.isWin && !Platform.isMacOS) { new Notice('当前插件支持 Windows 和 macOS 桌面版。'); return; }
    if (retryConnection && !this.connectionMatchesSettings(retryConnection)) return;
    const previous = this.catalogMatchesSettings() && this.catalog.job.scope?.type !== 'single' ? {
      catalog: this.catalog, selected: new Set(this.selected), savedIds: new Set(this.savedIds), articleIds: new Set(this.catalogArticleIds),
    } : null;
    this.historyConnection = null;
    this.fetchingCatalog = true; this.saveAfterFetch = null;
    this.running = true; this.stopping = false; this.logs = []; this.completed = 0; this.total = 0;
    this.clearCatalog();
    let catalog; let prior; let canSaveAfterFetch = false;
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
      const resume = scope.type === 'history' ? this.historyResume(prior) : null;
      const selected = previous?.selected ?? prior?.selection?.ids ?? [];
      job.pendingSelectionIds = [...selected, ...(prior?.pendingSelectionIds || [])];
      // Keep an existing directory intact until a new page has actually arrived.
      this.update(scope.type === 'album' ? `正在读取「${scope.title}」的合集目录…` : `正在尝试连接「${account.nickname}」的微信页面；已有连接可直接使用…`);
      const onPage = async state => {
          // A response already in flight when Stop was clicked is still useful.
          // Publish and checkpoint it before honoring cancellation.
          // Wait for validation before replacing a previous catalog with an empty one.
          if (prior && !state.articles.length) { this.checkStop(); return; }
          job.articles = state.articles; job.pages = [...state.pages]; job.unresolved = state.unresolved;
          job.status = 'ENUMERATING'; this.total = state.articles.length;
          await this.setCatalog(job, base, manifest);
          job.selection = { ids: [...this.selected] };
          this.update(this.stopping ? `正在停止拉取，已保留 ${this.total} 篇文章目录。`
            : `已取得 ${this.total} 篇文章，正在继续读取${scope.type === 'album' ? '合集' : '历史'}目录；可边拉取边勾选。`);
          await this.checkpoint(catalog); await this.writeIndex(catalog);
          this.checkStop();
      };
      const history = scope.type === 'album'
        ? await enumerateAlbum({ provider: albumProvider, target, firstPage, onPage, checkStop: () => this.checkStop() })
        : await this.readHistory(account, http, onPage, resume);
      this.checkStop();
      job.articles = history.articles; job.pages = history.pages; job.unresolved = history.unresolved;
      if (scope.type === 'album') {
        job.scope.countVerified = history.countVerified;
        const ids = new Set(history.articles.map(article => article.id));
        job.results = job.results.filter(result => ids.has(result.id));
      } else {
        job.seedArticleFound = history.articles.some(article => article.id === account.seedId || article.url === source);
        if (!job.seedArticleFound) throw new ProbeError('KNOWN_ARTICLE_MISSING', '无法在历史目录中核实入口文章的标识，不能认定目录完整。');
      }
      job.endpointExhausted = true; job.directoryStatus = 'COMPLETE'; job.coverage = history.coverage; job.endReason = history.endReason;
      job.status = 'AWAITING_SELECTION';
      await this.setCatalog(job, base, manifest);
      job.selection = { ids: [...this.selected] };
      await this.checkpoint(catalog);
      await this.writeIndex(catalog);
      canSaveAfterFetch = true;
      this.total = history.articles.length;
      this.update(`目录已取得：「${this.catalogLabel(job)}」共 ${this.total} 篇。请勾选文章，再点击“保存所选文章”。`);
    } catch (error) {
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
        catalog.job.status = error.code === 'CANCELLED' ? 'PAUSED' : 'INCOMPLETE'; catalog.job.error = { code: error.code || 'LOCAL_ERROR' };
        catalog.job.endpointExhausted = false; catalog.job.directoryStatus = catalog.job.status;
        catalog.job.directoryError = catalog.job.error;
        delete catalog.job.coverage; delete catalog.job.endReason;
        if (catalog.job.scope.type === 'album') catalog.job.scope.countVerified = false;
        try {
          if (catalog.job.articles.length) {
            await this.setCatalog(catalog.job, catalog.base, catalog.manifest);
            catalog.job.selection = { ids: [...this.selected] };
            await this.checkpoint(catalog); await this.writeIndex(catalog);
            canSaveAfterFetch = error.code === 'CANCELLED';
            this.update(`${error.code === 'CANCELLED' ? '已停止拉取' : this.friendlyError(error)} 已保留 ${catalog.job.articles.length} 篇部分目录，可勾选保存；目录尚未拉完。`);
          } else if (!prior && !previous) await this.checkpoint(catalog);
        } catch { this.update('目录已保留在当前面板，但记录写入失败。请检查笔记库是否可写。'); }
      }
      if (!catalog?.job.articles.length) {
        if (previous) {
          this.catalog = previous.catalog; this.selected = previous.selected;
          this.savedIds = previous.savedIds; this.catalogArticleIds = previous.articleIds;
        } else this.clearCatalog();
      }
    } finally {
      const queued = this.saveAfterFetch; this.saveAfterFetch = null;
      this.running = false; this.fetchingCatalog = false;
      if (queued && canSaveAfterFetch && !this.unloading && this.catalog?.job === queued.job && this.catalogMatchesSettings()) {
        this.selected = new Set(queued.ids);
        await this.saveSelected();
      } else this.refreshViews();
    }
  }
  async retryImages() {
    if (this.running || !this.catalogMatchesSettings()) return;
    if (!this.settings.downloadImages) { new Notice('请先在设置中开启下载图片。'); return; }
    const catalog = this.catalog;
    const { base, job, resultsById } = catalog;
    const articles = job.articles.filter(article => needsImages(resultsById.get(article.id)));
    if (!articles.length) return;
    this.historyConnection = null; this.running = true; this.stopping = false;
    this.completed = 0; this.total = articles.length;
    this.startTransfer(articles.length, '张');
    this.update(`正在检查 ${articles.length} 篇笔记中的失败图片…`);
    let skipped = 0, remaining = 0;
    const flush = async () => {
      job.results = [...resultsById.values()];
      await this.checkpoint(catalog);
    };
    try {
      const images = this.createImages(), lookup = {};
      let lastWrite = Date.now(), lastUpdate = lastWrite;
      for (const article of articles) {
        this.checkStop();
        const result = resultsById.get(article.id);
        try {
          const name = await this.findExistingArticle(base, article, true, lookup);
          if (!name) throw new ProbeError('FILE_MISSING', '未找到原笔记。');
          const file = this.app.vault.getAbstractFileByPath(`${base}/${name}`);
          const before = await this.app.vault.read(file);
          if (noteArticleId(before) !== article.id) throw new ProbeError('FILE_CONFLICT', '笔记来源已改变。');
          const patch = await repairImages(before, result, url => this.saveImage(base, images, url), () => this.checkStop());
          this.checkStop();
          if (patch.repaired) {
            // Obsidian performs the comparison and replacement as one operation.
            await this.app.vault.process(file, text => {
              if (text !== before || file.path !== `${base}/${name}`) throw new ProbeError('FILE_CHANGED', '笔记已被修改。');
              return patch.text;
            });
          }
          resultsById.set(article.id, { ...patch.result, file: name });
          this.transfer.downloaded += patch.repaired;
          if (patch.failed) remaining++;
        } catch (error) {
          if (error.code === 'CANCELLED') throw error;
          skipped++;
        }
        this.transfer.processed = ++this.completed;
        if (this.completed < this.total && (this.completed % CHECKPOINT_CHANGES === 0 || Date.now() - lastWrite >= CHECKPOINT_MS)) {
          await flush(); lastWrite = Date.now();
        }
        if (Date.now() - lastUpdate >= 150) {
          this.update(`已检查 ${this.completed}/${this.total} 篇，已补 ${this.transfer.downloaded} 张图片。`, { log: false });
          lastUpdate = Date.now();
        }
      }
      this.update(`补图完成，已补 ${this.transfer.downloaded} 张，${remaining} 篇仍有失败图片，${skipped} 篇因文件变化或读取异常跳过。`);
    } catch (error) {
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
      if (this.fetchingCatalog && !this.stopping && this.catalogMatchesSettings()) {
        const ids = this.catalog.job.articles.filter(article => this.selected.has(article.id)).map(article => article.id);
        if (!ids.length) { new Notice('请先勾选要保存的文章。'); return; }
        this.saveAfterFetch = { job: this.catalog.job, ids };
        this.stopping = true;
        this.update(`正在停止拉取，当前请求结束后保存已勾选的 ${ids.length} 篇文章。`);
      }
      return;
    }
    if (!this.catalogMatchesSettings()) { new Notice('文章链接或保存文件夹已改变，请重新获取目录。'); return; }
    const catalog = this.catalog;
    const { job, base } = catalog;
    // Freeze the requested IDs: filtering or UI changes cannot broaden this download.
    const articles = job.articles.filter(article => retryFailed
      ? retryableArticle(catalog.resultsById.get(article.id)) : this.selected.has(article.id));
    if (!articles.length) { new Notice('请先勾选要保存的文章。'); return; }
    this.historyConnection = null;
    this.running = true; this.stopping = false; this.completed = 0; this.total = articles.length;
    const downloadImages = this.settings.downloadImages;
    job.status = 'DOWNLOADING_SELECTION'; delete job.error;
    this.startTransfer(articles.length, '篇');
    job.selection = { ids: retryFailed ? [...this.selected] : articles.map(article => article.id),
      startedAt: new Date().toISOString(), total: articles.length };
    let failures = 0; let unavailable = 0;
    const results = catalog.resultsById;
    const lookup = {};
    const flush = async () => {
      // The interrupted network request is retryable, but not a completed result.
      job.results = [...results.values()].filter(result => result.id !== job.interruptedId);
      await this.checkpoint(catalog);
    };
    try {
      // Store the exact selection before starting. On restart, setCatalog reconciles
      // files written since the last checkpoint against their frontmatter IDs.
      await flush();
      this.update(retryFailed ? `正在重试 ${this.total} 篇失败文章…` : `准备保存勾选的 ${this.total} 篇文章…`);
      const http = this.createHttp();
      const images = this.createImages();
      let dirty = 0, lastWrite = Date.now(), lastUpdate = lastWrite;
      for (const [i, article] of articles.entries()) {
        this.checkStop();
        try {
          const result = await this.saveArticleFile({ article, account: job.account, base, http, images, downloadImages, lookup });
          const previous = results.get(article.id);
          if (result.status === 'existing' && ['saved', 'existing'].includes(previous?.status)) {
            if (previous.file !== result.file) {
              results.set(article.id, { ...previous, file: result.file });
              dirty++;
            }
          } else {
            results.set(article.id, result);
            dirty++;
          }
          this.completed++;
          if (result.status === 'saved') this.transfer.downloaded++;
          this.savedIds.add(article.id); this.selected.delete(article.id);
        } catch (error) {
          if (error.code === 'NETWORK_ERROR') {
            job.interruptedId = article.id;
            results.set(article.id, { id: article.id, status: 'failed', code: error.code });
          }
          if (['CANCELLED', 'RATE_LIMITED', 'VERIFICATION_REQUIRED', 'NETWORK_ERROR'].includes(error.code)) throw error;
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
      job.status = failures ? 'PARTIAL_SELECTION' : unavailable ? 'SELECTED_ARTICLES_WITH_UNAVAILABLE' : 'SELECTED_ARTICLES_SAVED';
      job.unavailableCount = [...results.values()].filter(result => result.code === 'ARTICLE_PRIVATE').length;
      job.selection.finishedAt = new Date().toISOString();
      this.update(`${retryFailed ? '重试' : '所选文章处理'}完成：已保存 ${this.completed}/${this.total} 篇，访问受限 ${unavailable} 篇，失败 ${failures} 篇。`);
      new Notice(`所选文章已保存：${this.completed}/${this.total} 篇`);
    } catch (error) {
      job.status = error.code === 'CANCELLED' ? 'PAUSED' : 'INCOMPLETE'; job.error = { code: error.code || 'LOCAL_ERROR' };
      this.update(this.friendlyError(error));
    } finally {
      this.finishTransfer();
      try {
        Object.assign(job.selection, { saved: this.completed, unavailable, failed: failures });
        await flush();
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
    this.catalogTitle = this.catalogEl.createEl('h3', { text: '2. 勾选文章' });
    const stats = this.catalogEl.createDiv({ cls: 'wechat-stats' });
    this.metrics = {};
    for (const [key, label] of Object.entries({ saved: '已保存', pending: '未保存', failed: '保存失败', unavailable: '访问受限', images: '本地图片' })) {
      const cell = stats.createDiv();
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
    const saveActions = this.catalogEl.createDiv({ cls: 'wechat-actions' });
    this.saveButton = saveActions.createEl('button', { text: '保存所选文章', cls: 'mod-cta' });
    this.saveButton.onclick = () => this.plugin.saveSelected();
    content.createEl('p', { cls: 'wechat-caveat', text: '单篇文章及公开合集通常不需要连接微信。历史目录可直接点击“获取文章目录”，只有连接不可用时才会显示微信操作提示。遇到验证或访问限制时按提示处理。' });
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
  resetFilters() {
    this.search.value = ''; this.from.value = ''; this.to.value = ''; this.onlyNew = false;
  }
  visibleArticles() {
    return filterArticles(this.plugin.catalog?.job.articles || [], { query: this.search.value, from: this.from.value,
      to: this.to.value, newIds: this.onlyNew ? this.newIds : null });
  }
  selectVisible(unsavedOnly) {
    if (!this.plugin.canSelectArticles()) return;
    for (const article of this.visibleArticles()) {
      if (!unsavedOnly || !this.plugin.savedIds.has(article.id)) this.plugin.selected.add(article.id);
    }
    return this.plugin.selectionChanged();
  }
  refreshCatalog() {
    const job = this.plugin.catalog?.job;
    this.catalogEl.hidden = !job;
    if (!job) {
      this.renderedArticles = null;
      this.rowsById = null; this.rowControls = []; this.articleList.empty();
      return;
    }
    if (this.filterTask !== this.plugin.catalog.manifest) {
      this.filterTask = this.plugin.catalog.manifest; this.resetFilters();
      this.rowsById = null;
    }
    if (this.increment !== job.lastIncrement) {
      this.increment = job.lastIncrement;
      this.newIds = new Set(job.lastIncrement?.ids || []);
      this.onlyNew = false;
    }
    const stats = catalogStats(job.articles, this.plugin.catalog.resultsById);
    for (const [key, el] of Object.entries(this.metrics)) el.setText(String(stats[key]));
    this.retries.hidden = !stats.retryable && !stats.imageNotes;
    this.retryFailed.setText(`重试失败文章（${stats.retryable}）`);
    this.retryFailed.disabled = this.plugin.running || !stats.retryable;
    this.retryImages.setText(`重试失败图片（${stats.imageNotes} 篇）`);
    this.retryImages.disabled = this.plugin.running || !stats.imageNotes || !this.plugin.settings.downloadImages;
    this.retryImages.title = this.plugin.settings.downloadImages ? '补齐本任务的失败图片，保留笔记正文，不受筛选影响' : '请先在设置中开启下载图片';
    this.catalogTitle.setText(`${this.plugin.catalogLabel(job)} · ${job.articles.length} 篇`);
    this.catalogProgress.setText(this.plugin.fetchingCatalog
      ? this.plugin.stopping ? `正在停止 · 已取得 ${job.articles.length} 篇，当前请求结束后保留目录和勾选。`
        : `正在拉取 · 已取得 ${job.articles.length} 篇，目录尚未完整。可先勾选，随时停止拉取并保存。`
      : job.scope?.type === 'single' ? '单篇归档记录 · 仅列出手动提交过的文章。'
      : job.lastIncrement ? `最近检查新增 ${job.lastIncrement.ids.length} 篇 · 较早的变动请用完整刷新核对。`
      : job.endpointExhausted ? `目录已遍历 · ${job.articles.length} 篇（仅当前可访问的内容）。`
        : `部分目录 · 已取得 ${job.articles.length} 篇，尚未拉完。可勾选保存，或重新拉取目录。`);
    const selectable = this.plugin.canSelectArticles();
    this.newOnly.hidden = !this.newIds?.size;
    this.newOnly.disabled = !selectable;
    this.newOnly.setText(this.onlyNew ? '显示全部文章' : `只看新增（${this.newIds?.size || 0}）`);
    this.newOnly.setAttribute('aria-pressed', String(Boolean(this.onlyNew)));
    for (const control of [this.from, this.to, this.reset]) control.disabled = !selectable;
    const invalid = this.from.value && this.to.value && this.from.value > this.to.value;
    this.filterHint.setText(invalid ? '开始日期不能晚于结束日期。'
      : '日期按北京时间计算，包含起止当天。筛选不会取消勾选，重试按钮作用于整个任务。');
    const filters = JSON.stringify([this.search.value, this.from.value, this.to.value, this.onlyNew]);
    const visible = this.visibleArticles();
    if (this.renderedArticles !== job.articles || this.renderedQuery !== filters) {
      this.renderedArticles = job.articles; this.renderedQuery = filters;
      // Keep controls for entries still present in the same local task.
      if (!this.rowsById) {
        this.rowsById = new Map(); this.articleList.empty();
      } else if (this.rowsById.size > this.plugin.catalogArticleIds.size) {
        for (const id of this.rowsById.keys()) if (!this.plugin.catalogArticleIds.has(id)) this.rowsById.delete(id);
      }
      const scrollTop = this.articleList.scrollTop;
      const visibleIds = new Set(visible.map(article => article.id));
      for (const child of [...this.articleList.children]) if (!visibleIds.has(child.dataset.articleId)) child.remove();
      this.rowControls = [];
      let position = this.articleList.firstElementChild;
      for (const article of visible) {
        let control = this.rowsById.get(article.id);
        if (!control) {
          const row = this.articleList.createEl('label', { cls: 'wechat-article-row', attr: { 'data-article-id': article.id } });
          const checkbox = row.createEl('input', { attr: { type: 'checkbox' } });
          checkbox.onchange = () => {
            if (!this.plugin.canSelectArticles()) return;
            if (checkbox.checked) this.plugin.selected.add(article.id); else this.plugin.selected.delete(article.id);
            return this.plugin.selectionChanged();
          };
          const body = row.createDiv({ cls: 'wechat-article-details' });
          const title = body.createSpan({ cls: 'wechat-article-title' });
          const meta = body.createDiv({ cls: 'wechat-article-meta' });
          const date = meta.createSpan(); const state = meta.createSpan();
          control = { row, checkbox, title, date, state }; this.rowsById.set(article.id, control);
        }
        if (control.article !== article) {
          control.article = article;
          control.title.setText(article.title); control.date.setText(localDate(article.publishedAt));
          control.checkbox.setAttribute('aria-label', `选择文章：${article.title}`);
        }
        if (position !== control.row && (position || !control.row.parentNode)) this.articleList.insertBefore(control.row, position);
        position = control.row.nextElementSibling;
        this.rowControls.push(control);
      }
      if (!visible.length) this.articleList.createEl('p', { text: '没有匹配的文章，请调整筛选条件。', cls: 'wechat-caveat' });
      this.articleList.scrollTop = scrollTop;
    }
    for (const control of this.rowControls) {
      const { article, checkbox } = control;
      const checked = this.plugin.selected.has(article.id);
      if (checkbox.checked !== checked) checkbox.checked = checked;
      if (checkbox.disabled !== !selectable) checkbox.disabled = !selectable;
      const label = this.plugin.articleState(article);
      if (control.status !== label) { control.state.setText(label); control.status = label; }
    }
    const pending = job.pendingSelectionIds?.length || 0;
    this.selectionSummary.setText(`目录共 ${job.articles.length} 篇 · 当前显示 ${visible.length} 篇 · 已勾选 ${this.plugin.selected.size} 篇`
      + (pending ? ` · 等待目录匹配 ${pending} 篇` : ''));
    this.saveButton.setText(`${this.plugin.fetchingCatalog ? '停止拉取并保存所选' : '保存所选文章'}（${this.plugin.selected.size}）`);
    this.saveButton.disabled = !selectable || !this.plugin.selected.size || !this.plugin.catalogMatchesSettings();
    this.selectAll.disabled = !selectable || !visible.length;
    this.selectUnsaved.disabled = !selectable || !visible.some(article => !this.plugin.savedIds.has(article.id));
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
    this.startButton.setText(!job || job.scope?.type === 'single' ? '获取文章目录'
      : canCheckUpdates(job) ? '完整刷新' : '刷新文章目录');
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
