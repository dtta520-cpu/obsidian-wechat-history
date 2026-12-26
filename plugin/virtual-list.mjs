import { localDate } from '../src/catalog-tools.mjs';

// The list keeps selection on the model. A checkbox only exists while its
// article is in the visible window or the small buffer immediately around it.
const ROW_HEIGHT = 86;
const BUFFER = 5;
const VIRTUAL_THRESHOLD = 30;

export class ArticleList {
  constructor(view, element) {
    this.view = view;
    this.plugin = view.plugin;
    this.el = element;
    this.el.style.setProperty('--wechat-row-height', ROW_HEIGHT + 'px');
    this.top = element.createDiv({ cls: 'wechat-spacer', attr: { 'aria-hidden': 'true' } });
    this.bottom = element.createDiv({ cls: 'wechat-spacer', attr: { 'aria-hidden': 'true' } });
    this.empty = element.createEl('p', { text: '没有匹配的文章，请调整筛选条件。', cls: 'wechat-caveat' });
    this.controls = new Map();
    this.items = [];
    view.registerDomEvent(element, 'scroll', () => this.render(), { passive: true });
    view.registerDomEvent(element, 'keydown', event => this.moveFocus(event));
  }
  setItems(items, reset = false) {
    this.items = items;
    if (reset) this.el.scrollTop = 0;
    this.virtual = items.length > VIRTUAL_THRESHOLD;
    this.el.classList.toggle('is-virtual', this.virtual);
    this.empty.hidden = items.length > 0;
    this.render(true);
  }
  moveFocus(event) {
    if (!this.virtual || !event.target.matches?.('input[type=checkbox]')) return;
    const page = Math.max(1, Math.floor(this.el.clientHeight / ROW_HEIGHT));
    const i = Number(event.target.dataset.index);
    const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: this.items.length - 1,
      PageUp: i - page, PageDown: i + page }[event.key];
    if (next === undefined || !Number.isInteger(i)) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(next, this.items.length - 1));
    const top = index * ROW_HEIGHT;
    if (top < this.el.scrollTop) this.el.scrollTop = top;
    else if (top + ROW_HEIGHT > this.el.scrollTop + this.el.clientHeight) {
      this.el.scrollTop = top + ROW_HEIGHT - this.el.clientHeight;
    }
    this.render();
    this.controls.get(this.items[index].id)?.checkbox.focus({ preventScroll: true });
  }
  makeControl(article) {
    const row = this.el.createEl('div', { cls: 'wechat-article-row', attr: { 'data-article-id': article.id } });
    const label = row.createEl('label', { cls: 'wechat-article-main' });
    const checkbox = label.createEl('input', { attr: { type: 'checkbox' } });
    checkbox.onchange = () => {
      if (!this.plugin.canSelectArticles()) return;
      if (checkbox.checked) this.plugin.selected.add(article.id); else this.plugin.selected.delete(article.id);
      return this.plugin.selectionChanged();
    };
    const body = label.createDiv({ cls: 'wechat-article-details' });
    const title = body.createSpan({ cls: 'wechat-article-title' });
    const meta = body.createDiv({ cls: 'wechat-article-meta' });
    const open = row.createEl('button', { cls: 'wechat-open-note', text: '打开' });
    open.onclick = () => {
      const result = this.plugin.catalog.resultsById.get(article.id);
      if (result?.duplicateFiles?.length) this.view.showCopies(article, result);
      else return this.plugin.openLocalNote(article);
    };
    return { row, checkbox, open, title, date: meta.createSpan(), state: meta.createSpan() };
  }
  render(force = false) {
    const { items, el, plugin } = this;
    const count = items.length;
    const rows = this.virtual ? Math.ceil((el.clientHeight || 460) / ROW_HEIGHT) + 2 * BUFFER + 1 : count;
    const first = Math.max(0, Math.min(Math.floor((el.scrollTop || 0) / ROW_HEIGHT) - BUFFER, count - rows));
    const end = Math.min(count, first + rows);
    if (!force && first === this.first && end === this.end) return;
    this.first = first; this.end = end;
    const controls = new Map(), visible = [];
    const selectable = plugin.canSelectArticles();
    for (let i = first; i < end; i++) {
      const article = items[i];
      const control = this.controls.get(article.id) || this.makeControl(article);
      const { checkbox, row, title, date, state } = control;
      if (control.article !== article) {
        control.article = article;
        title.setText(article.title); date.setText(localDate(article.publishedAt));
      }
      if (control.index !== i) { control.index = i; checkbox.dataset.index = String(i); }
      const checked = plugin.selected.has(article.id);
      if (checkbox.checked !== checked) checkbox.checked = checked;
      if (checkbox.disabled !== !selectable) checkbox.disabled = !selectable;
      const label = plugin.articleState(article);
      const result = plugin.catalog.resultsById.get(article.id);
      control.open.hidden = !plugin.savedIds.has(article.id);
      if (!control.open.hidden) {
        control.open.setText(result?.duplicateFiles?.length ? '查看副本' : '打开');
        control.open.setAttribute('aria-label', control.open.textContent + ' · ' + article.title);
      }
      const details = result?.duplicateFiles?.length ? ' · ' + [result.file, ...result.duplicateFiles].join('、') : '';
      const description = `第 ${i + 1}/${count} 篇 · ${article.title} · ${label}${details}`;
      if (control.description !== description) {
        control.description = description;
        state.setText(label); row.title = description;
        checkbox.setAttribute('aria-label', `选择文章：${description}`);
      }
      controls.set(article.id, control);
      visible.push(control);
    }
    for (const [id, control] of this.controls) if (!controls.has(id)) control.row.remove();
    // Keep unchanged rows in place so incremental updates preserve focus.
    let position = this.top.nextElementSibling;
    for (const { row } of visible) {
      if (row !== position) el.insertBefore(row, position);
      position = row.nextElementSibling;
    }
    this.top.style.setProperty('--wechat-gap', first * ROW_HEIGHT + 'px');
    this.bottom.style.setProperty('--wechat-gap', (count - end) * ROW_HEIGHT + 'px');
    this.controls = controls;
    this.view.rowControls = visible;
  }
}
