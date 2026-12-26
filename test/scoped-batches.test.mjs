import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, jobFor, body, article, noteText, notePath, fail, manifest } from '../test-support/archive-fixtures.mjs';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { batchLimit, cooldownText } from '../src/batch-plan.mjs';
import { imageKey } from '../src/retry-images.mjs';

const cdn = 'https://mmbiz.qpic.cn/batch/';
const image = n => `<img data-src="${cdn}${n}">`;
const local = n => '![640](附件/' + imageKey(cdn + n) + '.png)';

test('save preview freezes confirmed IDs, preserves hidden choices, skips local notes, and can be cancelled', async () => {
  const job = jobFor(12), [a, b, c] = job.articles;
  const h = await setup(job, [[notePath(c), noteText(c)]]);
  const v = h.view;
  h.plugin.selected = new Set([a.id, b.id, c.id]);
  await h.plugin.selectionChanged();
  v.search.value = '测试文章 12'; v.search.oninput();
  v.saveButton.onclick();
  assert.equal(v.preview.scope, 'selected');
  assert.equal(v.preview.plan.saved, 1);
  assert.equal(v.preview.plan.hidden, 2);
  assert.equal(v.preview.plan.batch.length, 2);
  v.preview.cancel.onclick();
  assert.equal(h.requests.length, 0);
  v.saveButton.onclick();
  v.preview.scopes.filtered.onclick();
  assert.equal(v.preview.plan.batch.length, 1);
  assert.deepEqual(h.requests, []);
  await v.preview.confirm.onclick();
  assert.deepEqual(h.requests, [a.url]);
  assert.deepEqual([...h.plugin.selected], [b.id, c.id]);
  const reopened = await setup(job, [...h.files]);
  assert.deepEqual([...reopened.plugin.selected], [b.id]);
  assert.equal(h.networkAttempts, 0);
});

test('filter or selection changes invalidate a stale confirmation, including a stale select-all action', async () => {
  const h = await setup(jobFor(20)), v = h.view;
  await v.selectAll.onclick();
  v.saveButton.onclick();
  v.preview.scopes.all.onclick();
  const old = v.preview.confirm;
  v.search.value = '测试文章 19'; v.search.oninput();
  assert.equal(v.preview.el.hidden, true);
  await old.onclick();
  assert.equal(h.requests.length, 0);
  v.saveButton.onclick();
  v.preview.scopes.filtered.onclick();
  await v.clearSelection.onclick();
  assert.equal(v.preview.el.hidden, true);
  assert.equal(h.requests.length, 0);
});

test('failed and image retry previews never silently expand a single filtered choice into all twelve', async () => {
  for (const mode of ['retry', 'images']) {
    const job = jobFor(12);
    const extra = [];
    job.results = job.articles.map((a, i) => {
      if (mode === 'retry') return { id: a.id, status: 'failed', code: 'BODY_UNAVAILABLE' };
      extra.push([notePath(a), noteText(a, local(i))]);
      return { id: a.id, status: 'saved', file: notePath(a).split('/').pop(), missingImages: [imageKey(cdn + i) + '.png'] };
    });
    const h = await setup(job, extra), v = h.view;
    h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: body(mode === 'images' ? image(1) : '') }; } });
    v.search.value = '文章 11'; v.search.oninput();
    await v.selectAll.onclick();
    const button = mode === 'retry' ? v.retryFailed : v.retryImages;
    button.onclick();
    assert.equal(v.preview.plan.batch.length, 1);
    assert.equal(v.preview.plan.reread, mode === 'images' ? 1 : 0);
    v.preview.scopes.all.onclick();
    assert.equal(v.preview.plan.total, 12);
    assert.equal(v.preview.plan.batch.length, 10);
    assert.equal(v.preview.plan.hidden, 11);
    v.preview.scopes.filtered.onclick();
    assert.deepEqual(h.requests, []);
    await v.preview.confirm.onclick();
    assert.deepEqual(h.requests, [article(11).url]);
    assert.equal(h.images.length, mode === 'images' ? 1 : 0);
    assert.equal(h.networkAttempts, 0);
  }
});

test('5, default 10 and explicit 30 are hard per-click limits; retry cursor survives a new process', async () => {
  assert.equal(batchLimit(1000), 10);
  for (const limit of [5, 10, 30]) {
    const job = jobFor(35);
    job.results = job.articles.map(a => ({ id: a.id, status: 'failed', code: 'BODY_UNAVAILABLE' }));
    const h = await setup(job);
    h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: '<p>缺正文</p>' }; } });
    h.view.retryFailed.onclick();
    if (limit !== 10) h.view.preview.sizes[limit].onclick();
    await h.view.preview.confirm.onclick();
    assert.deepEqual(h.requests, job.articles.slice(0, limit).map(a => a.url));
    const r = await setup(job, [...h.files]);
    r.view.retryFailed.onclick();
    await r.view.preview.confirm.onclick();
    assert.deepEqual(r.requests, job.articles.slice(limit, limit + 10).map(a => a.url));
    assert.equal(h.networkAttempts + r.networkAttempts, 0);
  }
});

test('cooldown persists, disables every network entry point on restart, and keeps offline checks usable', async () => {
  assert.equal(cooldownText(1000, 1000), '');
  assert.match(cooldownText(16 * 60_000, 500), /16:00/);
  const job = jobFor(12);
  const h = await setup(job), v = h.view;
  h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); throw fail('RATE_LIMITED'); } });
  await v.selectAll.onclick(); v.saveButton.onclick();
  await v.preview.confirm.onclick();
  assert.equal(h.requests.length, 1);
  const resumed = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  await resumed.plugin.open();
  const view = resumed.leaves[0].view;
  assert.match(view.cooldown.textContent, /微信请求已暂停/);
  for (const button of [view.saveButton, view.retryImages, view.retryFailed, view.startButton, view.singleButton,
    view.checkButton, view.copy, view.restart, view.retryConnection]) assert.equal(button.disabled, true);
  assert.equal(view.inspect.disabled, false);
  await view.inspect.onclick();
  assert.equal(resumed.plugin.catalog.audit.checked, 0);
  resumed.plugin.settings.pausedUntil = Date.now() - 1;
  resumed.plugin.refreshViews();
  assert.equal(view.startButton.disabled, false);
  assert.equal(view.cooldown.hidden, true);
  assert.equal(resumed.networkAttempts, 0);
  h.plugin.onunload(); resumed.plugin.onunload();
});

test('151 unavailable images cannot starve the final URL across a restart; verified body is written first', async () => {
  const job = jobFor(2), [a, b] = job.articles;
  job.selection.ids = [a.id, b.id];
  const h = await setup(job);
  const html = body(Array.from({ length: 151 }, (_, i) => image(i)).join(''));
  h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: html }; } });
  let firstBody;
  h.plugin.createImages = () => ({ get: async url => {
    firstBody ??= h.files.get(notePath(a));
    h.images.push(url);
    throw fail('IMAGE_HTTP_ERROR');
  } });
  await h.plugin.saveSelected();
  assert.match(firstBody, /模拟文章正文/);
  assert.equal(h.images.length, 150);
  assert.equal(h.requests.length, 1);
  assert.equal(h.plugin.savedIds.has(a.id), true);
  assert.deepEqual([...h.plugin.selected], [b.id]);
  assert.equal(h.plugin.catalog.job.error.code, 'BATCH_LIMIT');
  assert.equal(h.files.get(manifest).includes(cdn), false);
  const r = await setup(job, [...h.files]);
  r.view.retryImages.onclick();
  assert.equal(r.view.preview.confirm.disabled, true, 'The selected unsaved article is not an image task');
  r.view.preview.scopes.filtered.onclick();
  await r.view.preview.confirm.onclick();
  assert.deepEqual(r.requests, []);
  assert.deepEqual(r.images, [cdn + '150']);
  assert.equal(r.plugin.catalog.resultsById.get(a.id).failedImageIds.length, 150);
  assert.equal(r.plugin.catalog.resultsById.get(a.id).imagesSaved, 1);
  assert.equal(r.plugin.catalog.resultsById.get(a.id).nextImageId, undefined);
  assert.equal(h.networkAttempts + r.networkAttempts, 0);
});

test('a rate limit or challenge partway through a note interrupts both queues without losing text and completed images', async () => {
  for (const code of ['RATE_LIMITED', 'VERIFICATION_REQUIRED']) {
    const job = jobFor(3), [a] = job.articles;
    job.selection.ids = job.articles.map(a => a.id);
    const h = await setup(job);
    h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: body(image(1) + image(2) + image(3)) }; } });
    h.plugin.createImages = () => ({ get: async url => {
      h.images.push(url);
      if (url === cdn + '2') throw fail(code);
      return { extension: 'png', data: Buffer.from('ok') };
    } });
    await h.plugin.saveSelected();
    assert.equal(h.requests.length, 1);
    assert.deepEqual(h.images, [cdn + '1', cdn + '2']);
    const text = h.files.get(notePath(a));
    assert.ok(text.includes(local(1)) && text.includes(cdn + '2') && text.includes(cdn + '3'));
    assert.equal(h.plugin.catalog.resultsById.get(a.id).failedImageIds.length, 2);
    assert.equal(h.plugin.catalog.job.error.code, code);
    assert.equal(h.networkAttempts, 0);
    h.plugin.onunload();
  }
});

test('hitting exactly 150 requests stops before a second body, even without an image 151', async () => {
  const job = jobFor(2), [a,b] = job.articles;
  job.selection.ids = [a.id,b.id];
  const h = await setup(job);
  const html = body(Array.from({ length: 150 }, (_, n) => image(n)).join(''));
  h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: html }; } });
  await h.plugin.saveSelected();
  assert.deepEqual(h.requests, [a.url]);
  assert.equal(h.images.length, 150);
  assert.equal(h.plugin.catalog.job.error.code, 'BATCH_LIMIT');
  assert.deepEqual([...h.plugin.selected], [b.id]);
  assert.equal(h.networkAttempts, 0);
});
