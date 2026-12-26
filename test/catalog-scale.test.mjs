import assert from 'node:assert/strict';
import test from 'node:test';
import { enumerateHistory } from '../src/core.mjs';
import { selectionPath } from '../src/catalog-storage.mjs';
import { setup, jobFor, article, manifest, notePath, noteText, page } from '../test-support/archive-fixtures.mjs';

const selection = selectionPath(manifest);
function scroll(h, index) {
  h.view.articleList.scrollTop = index * 86;
  h.view.articleList.dispatchEvent(new h.document.defaultView.Event('scroll'));
}
async function toggle(control, value = true) {
  control.checkbox.checked = value;
  await control.checkbox.onchange();
}

test('virtual rows stay bounded, retain cross-screen choices and reset scroll only on filter changes', async () => {
  const h = await setup(jobFor(3000));
  const { view, plugin } = h;
  const count = () => view.articleList.querySelectorAll('.wechat-article-row').length;
  assert.ok(count() < 25);
  assert.equal(view.rowControls[0].article.id, article(3000).id);
  await toggle(view.rowControls[0]);
  for (let i = 0; i < 3000; i += 29) {
    scroll(h, i);
    assert.ok(count() < 25);
    assert.ok(view.rowControls.some(c => c.article.id === article(3000 - i).id));
  }
  scroll(h, 2999);
  const last = view.rowControls.at(-1);
  assert.equal(last.article.id, article(1).id);
  await toggle(last);
  assert.equal(view.articleList.scrollTop, 2999 * 86);
  scroll(h, 0);
  assert.equal(view.rowControls[0].checkbox.checked, true);
  scroll(h, 1000);
  view.search.value = '测试文章 30'; view.search.oninput();
  assert.equal(view.articleList.scrollTop, 0);
  assert.match(view.selectionSummary.textContent, /其中 1 篇在筛选范围外/);
  assert.equal(view.visibleArticles().length, 12);
  view.reset.onclick();
  view.chooseStatus('selected');
  assert.equal(view.visibleArticles().length, 2);
  await toggle(view.rowControls[0], false);
  assert.equal(view.rowControls.length, 1);
  assert.equal(view.rowControls[0].article.id, article(1).id);
  assert.equal(plugin.selected.size, 1);
  view.reset.onclick();
  assert.equal(view.visibleArticles().length, 3000);
  assert.equal(h.networkAttempts, 0);
});

test('status, date, search, pending additions and quick filters compose independently of virtualization', async () => {
  const job = jobFor(1000);
  const [a,b,c,d,e,f] = job.articles;
  a.publishedAt = '2026-11-07T16:00:00Z';
  job.lastIncrement = { ids: [a.id, b.id] };
  job.pendingNewIds = [a.id, b.id, c.id, e.id];
  job.results = [
    { id: b.id, status: 'saved', failedImageIds: ['pic'] },
    { id: c.id, status: 'failed', code: 'NETWORK_ERROR' },
    { id: d.id, status: 'unavailable', code: 'ARTICLE_PRIVATE' },
    { id: e.id, status: 'saved', file: 'gone.md' },
    { id: f.id, status: 'failed', code: 'FILE_CONFLICT' },
  ];
  const { view, plugin } = await setup(job, [[notePath(b), noteText(b)]]);
  const expect = (...articles) => assert.deepEqual([...view.visibleArticles()].map(a => a.id), articles.map(a => a.id));
  view.metrics.saved.parentElement.onclick(); expect(b);
  view.metrics.saved.parentElement.onclick(); assert.equal(view.visibleArticles().length, 1000);
  view.chooseStatus('images'); expect(b);
  view.chooseStatus('failed'); expect(c, f);
  view.chooseStatus('unavailable'); expect(d);
  assert.equal(view.selectUnsaved.disabled, true);
  view.chooseStatus('missing'); expect(e);
  view.chooseStatus('problem'); expect(e, f);
  view.chooseStatus('recent'); expect(a, b);
  view.newOnly.onclick(); expect(a);
  view.chooseStatus('all'); expect(a, c, e);
  view.from.value = '2026-11-08'; view.to.value = view.from.value; view.to.oninput(); expect(a);
  view.reset.onclick(); view.search.value = '测试文章 9'; view.search.oninput();
  await view.selectAll.onclick();
  assert.equal(plugin.selected.size, 111);
  assert.ok(view.rowControls.length < 25);
  view.reset.onclick();
  await view.clearSelection.onclick();
  await view.selectUnsaved.onclick();
  assert.equal(plugin.selected.size, 997);
  for (const item of [b,d,f]) assert.ok(!plugin.selected.has(item.id));
});

test('12k: ten serial choices use a small companion file, including bulk selection, resume and revisions', async () => {
  const job = jobFor(12000);
  const h = await setup(job);
  const initial = h.files.get(manifest);
  let bytes = 0;
  for (let i = 0; i < 10; i++) {
    await toggle(h.view.rowControls[i]);
    bytes += Buffer.byteLength(h.files.get(selection));
  }
  assert.ok(bytes < Buffer.byteLength(initial), 'at least 90% smaller than ten full snapshots');
  assert.equal(h.files.get(manifest), initial);
  assert.deepEqual(h.writes, Array(10).fill(selection));
  const restored = await setup(job, [...h.files]);
  assert.deepEqual([...restored.plugin.selected], [...h.plugin.selected]);
  await restored.view.selectAll.onclick();
  assert.deepEqual(JSON.parse(restored.files.get(selection)).except, []);
  await toggle(restored.view.rowControls[3], false);
  assert.deepEqual(JSON.parse(restored.files.get(selection)).except, [job.articles[3].id]);
  const all = await setup(job, [...restored.files]);
  assert.equal(all.plugin.selected.size, 11999);
  assert.equal(all.plugin.selected.has(job.articles[3].id), false);
  await all.view.clearSelection.onclick();
  await toggle(all.view.rowControls[0]);
  const stale = all.files.get(selection);
  await all.plugin.saveSelected();
  assert.equal(all.requests.length, 1);
  const afterProgress = await setup(job, [...all.files]);
  assert.equal(afterProgress.plugin.selected.size, 0, 'Committed progress supersedes the old selection');
  assert.ok(afterProgress.plugin.catalog.job.indexPending);
  await afterProgress.plugin.rebuildIndex();
  const newer = JSON.parse(afterProgress.files.get(manifest));
  assert.ok(newer.revision);
  newer.selection.ids = [job.articles[3].id];
  const afterSave = await setup(newer, [[selection, stale]]);
  assert.deepEqual([...afterSave.plugin.selected], [job.articles[3].id]);
});

test('a selection cannot spread to another legacy catalog or replace an unreadable companion file', async () => {
  const previous = jobFor(500);
  const h = await setup(previous);
  await h.view.selectAll.onclick();
  const next = jobFor(500);
  next.articles[1] = article(2000);
  const other = await setup(next, [[selection, h.files.get(selection)]]);
  assert.equal(other.plugin.selected.size, 0);
  next.selection.ids = [next.articles[0].id];
  const corrupt = await setup(next, [[selection, 'broken']]);
  assert.equal(corrupt.view.visibleArticles().length, 500);
  assert.equal(corrupt.plugin.selected.size, 0);
  assert.ok(corrupt.notices.some(message => message.includes('勾选记录')));
  await toggle(corrupt.view.rowControls[3]);
  assert.equal(corrupt.files.get(selection), 'broken');
  assert.match(corrupt.plugin.status, /记录写入失败/);
});

test('rapid choices coalesce behind an in-flight write without losing the latest choice', async () => {
  const h = await setup(jobFor(500));
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const original = h.plugin.writeText.bind(h.plugin);
  h.plugin.writeText = async (...args) => { started.resolve(); await gate.promise; return original(...args); };
  const first = toggle(h.view.rowControls[0]);
  await started.promise;
  const rest = h.view.rowControls.slice(1, 10).map(control => toggle(control));
  const last = toggle(h.view.rowControls[1], false);
  gate.resolve();
  await Promise.all([first, ...rest, last]);
  assert.equal(h.writes.length, 2);
  assert.equal(h.plugin.selected.size, 9);
  assert.deepEqual(JSON.parse(h.files.get(selection)).ids, [...h.plugin.selected]);
});

test('pending additions survive an empty check, restart and a full refresh until each note is saved', async () => {
  const h = await setup(jobFor(10));
  const entries = jobFor(12).articles;
  const history = async (_, __, onPage) => enumerateHistory({ firstPage: page(0, entries, true), onPage });
  h.plugin.readHistory = history;
  await h.plugin.checkUpdates();
  await h.plugin.checkUpdates();
  const resumed = await setup(jobFor(10), [...h.files]);
  resumed.view.chooseStatus('recent');
  assert.equal(resumed.view.visibleArticles().length, 0);
  resumed.view.reset.onclick();
  resumed.view.newOnly.onclick();
  assert.equal(resumed.view.visibleArticles().length, 2);
  resumed.plugin.readHistory = history;
  await resumed.plugin.fetchCatalog();
  assert.equal(resumed.plugin.catalog.job.pendingNewIds.length, 2);
  await toggle(resumed.view.rowControls[0]);
  await resumed.plugin.saveSelected();
  const disk = JSON.parse(resumed.files.get(manifest));
  assert.deepEqual(disk.pendingNewIds, [article(11).id]);
  const reopened = await setup(disk, [...resumed.files]);
  reopened.view.newOnly.onclick();
  assert.equal(reopened.view.visibleArticles().length, 1);
  assert.equal(reopened.view.rowControls[0].article.id, article(11).id);
});
test('cancelling a large local restore keeps the ledger and blocks overlapping network actions', async () => {
  const h = await setup(jobFor(2500));
  const original = h.files.get(manifest);
  h.plugin.clearCatalog();
  const read = h.vault.read;
  const gate = Promise.withResolvers();
  h.vault.read = async file => { await gate.promise; return read(file); };
  const loading = h.plugin.restoreCatalog();
  assert.equal(h.plugin.running, true);
  assert.equal(h.view.startButton.disabled, true);
  await h.plugin.fetchCatalog();
  await h.plugin.saveSingleArticle();
  h.plugin.stopTask();
  gate.resolve();
  await loading;
  assert.equal(h.plugin.catalog, null);
  assert.equal(h.files.get(manifest), original);
  assert.equal(h.plugin.running, false);
  assert.equal(h.requests.length + h.images.length + h.networkAttempts, 0);
  assert.deepEqual(h.writes, []);
  await h.plugin.restoreCatalog();
  assert.equal(h.plugin.catalog.job.articles.length, 2500);
});
