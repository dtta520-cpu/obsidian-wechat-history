import { Notice } from 'obsidian';
import { previewLinks, importBatch } from './link-import.mjs';
import { queueCount, saveQueue } from './import-queue.mjs';
import { optionGroup, limitOptions } from './preview.mjs';
import { IMPORT_BYTES } from '../src/link-import.mjs';

const PAGE = 20;
export class LinkPanel {
  constructor(view, parent, actions) {
    this.plugin = view.plugin;
    this.view = view;
    this.selected = new Set();
    this.limit = 10;
    this.toggle = actions.createEl('button', { text: '批量导入链接', attr: { 'aria-expanded': 'false' } });
    const el = this.el = parent.createDiv({ cls: 'wechat-import wechat-preview', attr: { 'aria-label': '批量导入文章链接' } });
    el.hidden = true;
    this.toggle.onclick = () => {
      el.hidden = !el.hidden;
      this.toggle.setAttribute('aria-expanded', String(!el.hidden));
      if (!el.hidden) {
        if (this.plugin.historyConnection) this.plugin.cancelHistoryConnection();
        this.input.focus();
        this.refresh();
      }
    };
    el.createEl('h4', { text: '批量导入文章链接' });
    this.input = el.createEl('textarea', { attr: { rows: '4', placeholder: '粘贴文章链接、混合文本或 Markdown…', 'aria-label': '批量粘贴文章链接' } });
    this.input.oninput = () => { this.data = null; this.refresh(); };
    const source = el.createDiv({ cls: 'wechat-options' });
    this.file = source.createEl('input', { attr: { type: 'file', accept: '.txt,.md,text/plain,text/markdown', 'aria-label': '选择 TXT 或 Markdown 文件' } });
    this.file.hidden = true;
    this.chooseFile = source.createEl('button', { text: '选择 TXT / Markdown 文件' });
    this.chooseFile.onclick = () => {
      if (this.plugin.historyConnection) this.plugin.cancelHistoryConnection();
      this.file.click();
    };
    this.file.onchange = async () => {
      const file = this.file.files?.[0];
      if (!file || this.plugin.running) return;
      try {
        if (file.size > IMPORT_BYTES || !/\.(?:txt|md)$/i.test(file.name)) {
          new Notice('请选择 32 MiB 以内的 TXT 或 Markdown 文件。'); return;
        }
        this.input.value = await file.text();
        this.input.oninput();
      } catch { new Notice('无法读取文本，请使用 UTF-8 文件。'); }
      finally { this.file.value = ''; }
    };
    this.parse = source.createEl('button', { text: '离线解析', cls: 'mod-cta' });
    this.parse.onclick = () => this.analyze(this.input.value);
    this.resume = source.createEl('button', { text: '继续上次导入' });
    this.resume.onclick = async () => {
      const queue = this.plugin.settings.importQueue;
      if (this.plugin.running || !queue || queue.root !== this.plugin.settings.outputFolder) return;
      await this.analyze('', queue);
    };
    this.forget = source.createEl('button', { text: '清除待导入列表' });
    this.forget.onclick = async () => {
      if (this.plugin.running) return;
      try { await saveQueue(this.plugin, this.plugin.settings.outputFolder, []); }
      catch (error) { this.plugin.update(this.plugin.friendlyError(error)); return; }
      this.data = null; this.refresh();
    };
    el.createEl('p', { cls: 'wechat-caveat', text: '确认后将公开链接保存在插件目录，大列表单独存放。每批请求前再次核对本地笔记，按公众号写入单篇归档。不会拉取历史目录。' });
    this.result = el.createDiv();
    this.summary = this.result.createDiv({ cls: 'wechat-plan-summary', attr: { 'aria-live': 'polite' } });
    const nav = this.result.createDiv({ cls: 'wechat-options' });
    this.all = nav.createEl('button', { text: '全选可归档项' });
    this.all.onclick = () => { this.selectAll(); this.render(); };
    this.none = nav.createEl('button', { text: '取消全选' });
    this.none.onclick = () => { this.selected.clear(); this.render(); };
    this.prev = nav.createEl('button', { text: '上一页' });
    this.prev.onclick = () => { if (this.page) this.page--; this.render(); };
    this.pageLabel = nav.createSpan();
    this.next = nav.createEl('button', { text: '下一页' });
    this.next.onclick = () => { this.page++; this.render(); };
    this.list = this.result.createDiv({ cls: 'wechat-plan-list' });
    this.sizes = optionGroup(this.result, '本批上限', limitOptions, this.limit, value => { this.limit = value; this.renderSummary(); });
    this.confirm = this.result.createEl('button', { cls: 'mod-cta' });
    this.confirm.onclick = async () => {
      if (this.confirm.disabled) return;
      try { await importBatch(this.plugin, this.data, this.selected, this.limit); }
      catch (error) { this.plugin.update(this.plugin.friendlyError(error)); }
      this.render();
      this.view.refreshTasks();
    };
  }
  async analyze(text, queue) {
    if (this.plugin.running) return;
    this.data = null;
    try {
      this.data = await previewLinks(this.plugin, text, queue);
      this.input.value = '';
      this.page = 0; this.selectAll();
    } catch (error) { this.plugin.update(this.plugin.friendlyError(error)); }
    this.refresh();
  }
  selectAll() {
    this.selected = new Set(this.data.rows.filter(row => !row.saved && !row.conflict && !row.error).map(row => row.id));
  }
  refresh() {
    const { running, settings } = this.plugin;
    const queue = settings.importQueue;
    this.toggle.setText(queue ? `批量导入（待处理 ${queueCount(queue)}）` : '批量导入链接');
    this.toggle.disabled = running;
    this.input.disabled = this.file.disabled = this.chooseFile.disabled = this.parse.disabled = running;
    this.forget.hidden = !queue;
    this.resume.hidden = !queue || queue.root !== settings.outputFolder;
    this.forget.disabled = this.resume.disabled = running;
    if (this.data?.root !== settings.outputFolder) this.data = null;
    if (!this.el.hidden) this.render();
  }
  renderSummary() {
    if (!this.data) return;
    const { rows, duplicates, invalid, unreadable } = this.data;
    let saved = 0, unknown = 0, blocked = 0;
    for (const row of rows) {
      if (row.saved) saved++;
      else if (row.conflict || row.error) blocked++;
      else if (row.short && !row.knownId) unknown++;
    }
    const count = Math.min(this.limit, this.selected.size);
    this.summary.setText(`共 ${rows.length} 条 · 重复 ${duplicates} · 无效 ${invalid} · 已归档 ${saved} · 冲突或失败 ${blocked} · 待联网识别短链接 ${unknown}。`
      + `已勾选 ${this.selected.size} 条，本批按列表顺序处理 ${count} 条，剩余 ${this.selected.size - count} 条。`
      + (unreadable ? `有 ${unreadable} 份本地记录无法读取，请先检查归档。` : ''));
    this.confirm.disabled = !count || this.plugin.running || this.plugin.settings.pausedUntil > Date.now();
    this.confirm.setText(`确认归档 ${count} 条链接`);
  }
  render() {
    this.result.hidden = !this.data;
    if (!this.data) { this.list.empty(); return; }
    const { rows } = this.data;
    const busy = this.plugin.running;
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    this.pageLabel.setText(`${this.page + 1} / ${pages}`);
    this.prev.disabled = busy || this.page === 0;
    this.next.disabled = busy || this.page + 1 >= pages;
    this.none.disabled = this.all.disabled = busy;
    for (const b of Object.values(this.sizes)) b.disabled = busy;
    this.list.empty();
    for (const row of rows.slice(this.page * PAGE, this.page * PAGE + PAGE)) {
      const line = this.list.createEl('label');
      const checkbox = line.createEl('input', { attr: { type: 'checkbox' } });
      checkbox.disabled = Boolean(busy || row.saved || row.conflict || row.error);
      checkbox.checked = this.selected.has(row.id);
      checkbox.onchange = () => {
        if (checkbox.disabled) return;
        if (checkbox.checked) this.selected.add(row.id); else this.selected.delete(row.id);
        this.renderSummary();
      };
      const status = row.saved ? '已归档' : row.error ? '失败，需重新核对' : row.conflict ? '来源冲突'
        : row.account || (row.short ? '短链接 · 待识别' : '待归档');
      line.createSpan({ text: status + ' · ' + (row.title || row.url), attr: { title: row.url } });
    }
    this.renderSummary();
  }
}
