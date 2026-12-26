import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveIndex } from '../src/archive-index.mjs';
import { progressPath, selectionPath } from '../src/catalog-storage.mjs';
import { article, jobFor, base, setup, body } from '../test-support/archive-fixtures.mjs';
import { pluginHarness } from '../test-support/plugin-harness.mjs';

const ledger = base + '/单篇归档记录.json';
const index = base + '/单篇归档索引.md';
const progress = progressPath(ledger);
function single(n = 5000) {
  const job = jobFor(n);
  job.scope = { type: 'single' };
  job.endpointExhausted = false;
  job.selection.ids = [article(21).id];
  return job;
}
async function existing(job, platform = 'win32') {
  const initial = archiveIndex(job) + '\n个人批注\n';
  const h = await setup(null, [[ledger, JSON.stringify(job)], [index, initial]], { platform });
  return { ...h, initial, links: h.view.links };
}

test('5k single batches preserve the legacy snapshot, account selection and manual annotations through restart and merge', async () => {
  const job = single();
  const { plugin, links, files, initial, writes, requests } = await existing(job, 'darwin');
  await plugin.switchTask(ledger);
  plugin.selected.add(article(22).id);
  await plugin.selectionChanged();
  assert.ok(files.has(selectionPath(ledger)));
  const urls = Array.from({ length: 12 }, (_, i) => article(5001 + i).url);
  links.toggle.onclick();
  await links.analyze(urls.join('\n'));
  links.sizes[5].onclick();
  await links.confirm.onclick();
  await links.confirm.onclick();
  assert.deepEqual(requests, urls.slice(0, 10));
  assert.ok(writes.filter(p => p === progress).length === 2);
  assert.equal(files.get(ledger), JSON.stringify(job));
  assert.equal(files.get(index), initial);
  assert.equal(JSON.parse(files.get(progress)).articles.length, 10);
  assert.equal(plugin.catalog.job.articles.length, 5010);
  assert.equal(plugin.savedIds.size, 10);
  assert.ok(plugin.catalog.job.indexPending);
  assert.equal(links.selected.size, 2);
  const r = await pluginHarness({ settings: plugin.settings, initialFiles: files });
  assert.equal(r.plugin.catalog.job.articles.length, 5010);
  assert.equal(r.plugin.savedIds.size, 10);
  assert.deepEqual([...r.plugin.selected], [article(22).id, article(21).id]);
  await r.plugin.open();
  const panel = r.leaves[0].view.links;
  panel.toggle.onclick();
  await panel.resume.onclick();
  const calls = [];
  r.plugin.createHttp = () => ({ get: async url => { calls.push(url); return { body: body() }; } });
  await panel.confirm.onclick();
  assert.deepEqual(calls, urls.slice(10));
  assert.equal(r.settings.importQueue, undefined);
  assert.equal(r.plugin.catalog.job.articles.length, 5012);
  await r.plugin.rebuildIndex();
  assert.equal(JSON.parse(r.files.get(ledger)).articles.length, 5012);
  assert.match(r.files.get(index), /单篇保存记录共 \*\*5012 条/);
  assert.ok(r.files.get(index).endsWith('\n个人批注\n'));
  assert.ok([...r.files].some(([path, data]) => path.endsWith('.bak') && data === initial));
  const again = await pluginHarness({ settings: r.settings, initialFiles: r.files });
  assert.equal(again.plugin.catalog.job.articles.length, 5012);
  assert.equal(again.plugin.savedIds.size, 12);
  assert.equal(again.plugin.catalog.job.indexPending, undefined);
  assert.equal(again.networkAttempts + r.networkAttempts, 0);
});

test('direct single progress survives an interrupted image, retry, a changed first article and a subsequent batch', async () => {
  const job = single();
  job.revision = 'revision-A';
  const { plugin, links, files, initial, writes } = await existing(job);
  const url = 'https://mmbiz.qpic.cn/synthetic-retained/0';
  await plugin.switchTask(ledger);
  let snapshot;
  plugin.createHttp = () => ({ get: async () => ({ body: '<script>var ct="1900000000";</script>' + body('<img data-src="' + url + '">') }) });
  plugin.createImages = () => ({ get: async () => {
    snapshot = new Map(files);
    throw Object.assign(new Error('failure'), { code: 'IMAGE_NETWORK_ERROR' });
  } });
  links.toggle.onclick();
  await links.analyze(article(5001).url);
  await links.confirm.onclick();
  assert.equal(plugin.catalog.job.articles[0].id, article(5001).id);
  assert.equal(plugin.catalog.job.articles.length, 5001);
  const previous = await pluginHarness({ settings: plugin.settings, initialFiles: files });
  assert.ok(previous.plugin.catalog);
  assert.equal(previous.plugin.catalog.job.articles.length, 5001);
  assert.equal(previous.plugin.catalog.resultsById.get(article(5001).id).failedImageIds.length, 1);
  plugin.settings.articleUrl = article(5002).url;
  await plugin.saveSingleArticle();
  assert.equal(files.get(index), initial);
  assert.ok(!writes.includes(ledger) && !writes.includes(index));
  assert.equal(JSON.parse(snapshot.get(progress)).articles.length, 2);
  const r = await setup(null, [...snapshot]);
  await r.plugin.switchTask(ledger);
  assert.equal(r.plugin.catalog.job.articles.length, 5002);
  assert.equal(r.plugin.savedIds.size, 2);
  assert.equal(r.view.stats.imageNotes, 2);
  await r.plugin.retryImages();
  assert.deepEqual(r.images, [url]);
  assert.equal(r.view.stats.imageNotes, 0);
  assert.equal(r.files.get(ledger), JSON.stringify(job));
  const again = await pluginHarness({ settings: r.settings, initialFiles: r.files });
  assert.equal(again.plugin.catalog.job.articles.length, 5002);
  assert.deepEqual([...again.plugin.selected], job.selection.ids);
  assert.equal(again.plugin.savedIds.size, 2);
  assert.equal(again.networkAttempts + r.networkAttempts, 0);
});

test('a history task selection cannot leak into a large single record and a corrupt overlay is never trusted', async () => {
  const job = single();
  const history = jobFor(5);
  history.selection.ids = [article(2).id];
  const h = await setup(history, [[ledger, JSON.stringify(job)]]);
  const links = h.view.links;
  links.toggle.onclick();
  await links.analyze(article(5001).url);
  await links.confirm.onclick();
  assert.deepEqual([...h.plugin.selected], history.selection.ids);
  const data = JSON.parse(h.files.get(progress));
  assert.deepEqual(data.choice.ids, job.selection.ids);
  const restored = await h.plugin.readJob(ledger);
  assert.equal(restored.articles.length, 5001);
  assert.equal(restored.results.length, 1);
  const broken = structuredClone(data);
  broken.articles[0].url = article(5002).url;
  h.files.set(progress, JSON.stringify(broken));
  await assert.rejects(h.plugin.readJob(ledger), { code: 'INVALID_RECORD' });
  await h.plugin.switchTask(ledger);
  assert.equal(h.plugin.catalog.job.scope.type, 'history');
  assert.equal(h.files.get(progress), JSON.stringify(broken));
  assert.equal(h.networkAttempts, 0);
});

test('the first batch crossing 5000 commits a usable snapshot and subsequent appends use a recoverable overlay', async () => {
  const job = single(4995);
  const { plugin, files, links } = await existing(job);
  links.toggle.onclick();
  await links.analyze(Array.from({ length: 10 }, (_, i) => article(4996 + i).url).join('\n'));
  links.sizes[5].onclick();
  await links.confirm.onclick();
  const snapshot = files.get(ledger);
  assert.equal(JSON.parse(snapshot).articles.length, 5000);
  assert.ok(!files.has(progress));
  await links.confirm.onclick();
  assert.equal(files.get(ledger), snapshot);
  const merged = await plugin.readJob(ledger);
  assert.equal(merged.articles.length, 5005);
  assert.equal(merged.results.length, 10);
});

test('bounded single progress compacts and continues without treating the retired overlay as a second copy', async () => {
  const job = single();
  const { plugin, files, links, writes, initial, requests } = await existing(job);
  const total = 420;
  links.toggle.onclick();
  await links.analyze(Array.from({ length: total }, (_, i) => article(5001 + i).url).join('\n'));
  links.sizes[30].onclick();
  for (let n = 30; n <= total; n += 30) {
    await links.confirm.onclick();
    assert.equal(requests.length, n);
    assert.ok(Buffer.byteLength(files.get(progress)) <= 96 * 1024);
    const current = await plugin.readJob(ledger);
    assert.equal(current.articles.length, 5000 + n);
    assert.equal(current.results.length, n);
    assert.equal(new Set(current.articles.map(a => a.id)).size, current.articles.length);
  }
  assert.equal(files.get(index), initial);
  assert.equal(writes.filter(path => path === ledger).length, 1);
  assert.equal(links.selected.size, 0);
  const r = await setup(null, [...files]);
  await r.plugin.switchTask(ledger);
  assert.equal(r.plugin.catalog.job.articles.length, 5000 + total);
  assert.equal(r.plugin.savedIds.size, total);
  assert.deepEqual([...r.plugin.selected], job.selection.ids);
  assert.equal(r.networkAttempts, 0);
});
