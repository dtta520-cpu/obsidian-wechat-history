import { batchPlan, batchSizes } from '../src/batch-plan.mjs';
import { fingerprint } from '../src/core.mjs';

export function optionGroup(parent, label, options, initial, onChange) {
  const group = parent.createDiv({ cls: 'wechat-options', attr: { role: 'group', 'aria-label': label } });
  group.createSpan({ text: label });
  const buttons = {};
  for (const [value, text] of options) {
    const button = buttons[value] = group.createEl('button', { text,
      attr: { type: 'button', 'aria-pressed': String(initial === value) } });
    button.onclick = () => {
      for (const other of Object.values(buttons)) other.setAttribute('aria-pressed', String(button === other));
      onChange(value);
    };
  }
  return buttons;
}

export const limitOptions = batchSizes.map(n => [n, n + ' 篇']);
const labels = { save: '保存文章', retry: '重试失败文章', images: '补齐图片', rebuild: '更新本地索引' };

export class ActionPreview {
  constructor(view) {
    this.view = view;
    this.plugin = view.plugin;
    this.el = view.catalogEl.createDiv({ cls: 'wechat-preview', attr: { role: 'region', 'aria-label': '任务预览' } });
    this.close();
  }
  close() {
    this.el.hidden = true;
    this.el.empty();
    this.catalog = null;
    this.plan = null;
    this.indexVersion = null;
  }
  show(mode, anchor) {
    this.close();
    const { plugin, el, view } = this;
    if (!plugin.catalog || anchor.disabled) return;
    this.mode = mode;
    this.catalog = plugin.catalog;
    this.scope = plugin.selected.size || mode === 'save' ? 'selected' : 'filtered';
    this.limit = 10;
    this.anchor = anchor;
    this.version = this.catalog.version;
    this.selection = this.catalog.selectionVersionUI;
    this.query = view.renderedQuery;
    this.download = plugin.settings.downloadImages;
    el.hidden = false;
    anchor.parentElement.after(el);
    el.createEl('h4', { text: labels[mode] + ' · 操作预览' });
    if (mode !== 'rebuild') {
      this.scopes = optionGroup(el, '操作范围', [['selected', '仅勾选'], ['filtered', '当前筛选'], ['all', '整个任务']],
        this.scope, value => { this.scope = value; this.render(); });
      this.sizes = optionGroup(el, '本批上限', limitOptions, this.limit, value => { this.limit = value; this.render(); });
    }
    this.summary = el.createDiv({ cls: 'wechat-plan-summary', attr: { 'aria-live': 'polite' } });
    this.detail = el.createDiv({ cls: 'wechat-plan-list' });
    const buttons = el.createDiv({ cls: 'wechat-actions' });
    this.cancel = buttons.createEl('button', { text: '取消' });
    this.cancel.onclick = () => { this.close(); anchor.focus(); };
    this.confirm = buttons.createEl('button', { cls: 'mod-cta' });
    this.confirm.onclick = () => this.start();
    this.render();
    el.scrollIntoView?.({ block: 'nearest' });
    this.cancel.focus({ preventScroll: true });
  }
  sync() {
    if (!this.catalog) return;
    if (this.catalog !== this.plugin.catalog || this.anchor.disabled || this.version !== this.catalog.version
      || this.selection !== this.catalog.selectionVersionUI || this.query !== this.view.renderedQuery
      || this.download !== this.plugin.settings.downloadImages) this.close();
  }
  render() {
    const { mode, catalog, plugin, summary, detail, confirm } = this;
    detail.empty();
    if (mode === 'rebuild') {
      const file = plugin.indexPath(catalog);
      const { vault } = plugin.app;
      const current = vault.getAbstractFileByPath(file);
      this.indexVersion = current ? vault.read(current).then(fingerprint, () => false) : Promise.resolve(null);
      summary.setText((catalog.audit?.message || `将同步 ${catalog.job.articles.length} 篇的最新归档状态。`)
        + ' 仅更新归档记录和索引的自动区域。有变化时先在原目录备份现有索引为 .bak。保留所有笔记、批注、重复文件和附件。');
      detail.createEl('p', { text: file });
      confirm.setText('确认更新索引');
      return;
    }
    const plan = this.plan = batchPlan({ catalog, mode, selected: plugin.selected, visible: this.view.visibleArticles(),
      scope: this.scope, limit: this.limit });
    summary.setText(`范围 ${plan.count} 篇（筛选外 ${plan.hidden} 篇） · 本地已归档 ${plan.saved} 篇 · 跳过 ${plan.excluded} 篇。`
      + `待处理 ${plan.total} 篇，本批 ${plan.batch.length} 篇，剩余 ${plan.remaining} 篇。`
      + (mode === 'images' ? `最多需重读 ${plan.reread} 篇原文，跳过重复和读取异常的笔记。` : '')
      + (this.download ? '图片最多请求 150 次，遇限即停。' : '本批保留远程图片。')
      + (plan.batch.length ? '' : '当前范围没有可处理的文章，请调整勾选或范围。'));
    for (const item of plan.batch) detail.createDiv({ text: item.title });
    confirm.disabled = !plan.batch.length;
    confirm.setText(`确认${labels[mode]}（${plan.batch.length}）`);
  }
  start() {
    this.sync();
    if (!this.catalog || this.confirm.disabled) return;
    const { plan, mode, limit, plugin, indexVersion } = this;
    this.close();
    if (mode === 'rebuild') return plugin.rebuildIndex(indexVersion);
    const options = { ids: new Set(plan.batch.map(a => a.id)), limit, next: plan.next };
    if (mode === 'images') return plugin.retryImages(options);
    return plugin.saveSelected({ ...options, retryFailed: mode === 'retry' });
  }
}
