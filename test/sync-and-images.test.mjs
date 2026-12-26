import assert from 'node:assert/strict';
import test from 'node:test';
import { enumerateHistory } from '../src/core.mjs';
import { progressPath, selectionPath, refreshPath } from '../src/catalog-storage.mjs';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { setup, jobFor, base, article, page, manifest, index, noteText, notePath } from '../test-support/archive-fixtures.mjs';

test('an old Mac repair preview cannot revert a Windows update with a new saved article', async () => {
  const job = jobFor(20), existing = article(3), incoming = article(21);
  const seed = await setup(job, [[notePath(existing), noteText(existing)]]);
  await seed.plugin.checkIntegrity();
  await seed.plugin.rebuildIndex();
  const mac = await setup(job, [...seed.files], { platform: 'darwin' });
  const win = await setup(job, [...seed.files]);
  await mac.view.inspect.onclick();
  mac.view.rebuild.onclick();
  win.plugin.readHistory = async (_, __, onPage) => enumerateHistory({
    firstPage: page(0, [incoming, ...job.articles.slice(0, 9)], true), onPage,
  });
  await win.plugin.checkUpdates();
  win.plugin.selected.add(incoming.id);
  await win.plugin.saveSelected();
  assert.equal(JSON.parse(win.files.get(manifest)).articles.length, 21);
  for (const [path, data] of win.files) mac.files.set(path, data);
  await mac.view.preview.confirm.onclick();
  assert.match(mac.plugin.status, /重新载入/);
  assert.deepEqual(mac.writes, []);
  assert.deepEqual(mac.files, win.files);
  assert.equal(mac.view.reloadTask.hidden, false);
  await mac.view.reloadTask.onclick();
  assert.equal(mac.view.reloadTask.hidden, true);
  assert.equal(mac.plugin.catalog.job.articles.length, 21);
  assert.ok(mac.plugin.savedIds.has(incoming.id));
  assert.equal(mac.files.get(notePath(existing)), noteText(existing));
  assert.equal(mac.networkAttempts + win.networkAttempts, 0);
});

test('repair checks incoming selection, progress, draft and index independently, including file creation and removal', async () => {
  const job = jobFor(5000);
  for (const side of ['choice', 'progress', 'draft', 'index', 'delete']) {
    const a = await setup(job), b = await setup(job);
    await a.plugin.checkIntegrity();
    a.view.rebuild.onclick();
    b.plugin.selected.add(article(133).id);
    if (side === 'choice') {
      await b.plugin.selectionChanged();
      a.files.set(selectionPath(manifest), b.files.get(selectionPath(manifest)));
    } else if (side === 'progress') {
      await b.plugin.saveSelected();
      a.files.set(progressPath(manifest), b.files.get(progressPath(manifest)));
    } else if (side === 'draft') a.files.set(refreshPath(manifest), JSON.stringify({ ...job, refreshBase: 'draft' }));
    else if (side === 'index') {
      await b.plugin.checkIntegrity(); await b.plugin.rebuildIndex();
      a.files.set(index, b.files.get(index));
    } else a.files.delete(manifest);
    const incoming = new Map(a.files);
    await a.view.preview.confirm.onclick();
    assert.match(a.plugin.status, /重新载入/, side);
    assert.deepEqual(a.writes, [], side);
    assert.deepEqual(a.files, incoming, side);
    if (side === 'choice') {
      const restart = await setup(job, [...a.files]);
      assert.deepEqual([...restart.plugin.selected], [article(133).id]);
    }
  }
});

test('same-size legacy edits and races inside Vault.process stop saves before requests', async () => {
  for (const count of [4, 5000]) {
    const h = await setup(jobFor(count));
    const changed = h.files.get(manifest).replace('测试文章 3', '外部文章 3');
    assert.notEqual(changed, h.files.get(manifest));
    if (count === 4) {
      const process = h.vault.process.bind(h.vault);
      h.vault.process = async (file, fn) => {
        h.files.set(manifest, changed);
        return process(file, fn);
      };
    } else h.files.set(manifest, changed);
    h.plugin.selected.add(article(1).id);
    await h.plugin.saveSelected();
    assert.match(h.plugin.status, /重新载入/);
    assert.equal(h.files.get(manifest), changed);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.writes, []);
    assert.equal(h.networkAttempts, 0);
  }
});

test('repeated checks reuse only stable headers, full checks bypass cache and failures are retried', async () => {
  const job = jobFor(2);
  const names = Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(24, '0') + '.png');
  const refs = names.map(name => '![640](附件/' + name + ')').join('\n');
  const bytes = new Uint8Array(1024 * 1024);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const folder = base + '/附件', target = folder + '/' + names[0];
  const h = await setup(job, [[folder, null], ...names.map(name => [folder + '/' + name, bytes.buffer]),
    ...job.articles.map(a => [notePath(a), noteText(a, refs)])]);
  let reads = 0, fail = false, mtime = 1000;
  const get = h.vault.getAbstractFileByPath;
  h.vault.getAbstractFileByPath = path => {
    const file = get(path);
    if (path === target && file) file.stat.mtime = mtime;
    return file;
  };
  h.vault.readBinary = async file => {
    reads++;
    if (file.path === target && fail) throw new Error('retry later');
    return h.files.get(file.path);
  };
  await h.view.inspect.onclick(); await h.view.inspect.onclick();
  assert.equal(reads, 50);
  assert.equal(h.plugin.catalog.audit.headersReused, 50);
  assert.equal(h.plugin.catalog.audit.suspiciousImages, 0);
  mtime++;
  h.files.set(target, new ArrayBuffer(bytes.length));
  await h.view.inspect.onclick();
  assert.equal(reads, 51);
  assert.equal(h.plugin.catalog.audit.suspiciousImages, 1);
  h.files.set(target, bytes.buffer);
  await h.view.inspectFull.onclick();
  assert.equal(reads, 101);
  assert.equal(h.plugin.catalog.audit.suspiciousImages, 0);
  h.vault.trigger('modify', get(target));
  fail = true; await h.view.inspect.onclick();
  assert.equal(h.plugin.catalog.audit.suspiciousImages, 1);
  fail = false; await h.view.inspect.onclick();
  assert.equal(reads, 103);
  assert.equal(h.plugin.catalog.audit.suspiciousImages, 0);
  mtime = undefined;
  await h.view.inspect.onclick(); await h.view.inspect.onclick();
  assert.equal(reads, 105);
  h.files.delete(target);
  await h.view.inspect.onclick();
  assert.equal(h.plugin.catalog.audit.missingImages, 1);
  assert.equal(h.networkAttempts + h.requests.length + h.images.length + h.writes.length, 0);
});

test('a crash between manual index and ledger writes requests an offline recheck on restart', async () => {
  const job = jobFor(4), a = article(2);
  const h = await setup(job, [[notePath(a), noteText(a)]]);
  const before = h.files.get(manifest);
  await h.plugin.checkIntegrity();
  const modify = h.vault.modify;
  h.vault.modify = async (file, data) => {
    if (file.path === manifest) throw new Error('interrupted');
    await modify(file, data);
  };
  await h.plugin.rebuildIndex();
  assert.equal(h.files.get(manifest), before);
  assert.ok(h.files.has(index));
  assert.equal(h.settings.pendingRepairs.length, 1);
  assert.equal(h.files.get(notePath(a)), noteText(a));
  const r = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  await r.plugin.open();
  const v = r.leaves[0].view;
  assert.match(v.indexSummary.textContent, /上次修复可能中断/);
  assert.equal(v.rebuild.hidden, true);
  assert.deepEqual(r.writes, []);
  await v.inspect.onclick();
  v.rebuild.onclick();
  await v.preview.confirm.onclick();
  assert.equal(r.settings.pendingRepairs, undefined);
  assert.equal(JSON.parse(r.files.get(manifest)).results.length, 1);
  assert.equal(r.files.get(notePath(a)), noteText(a));
  assert.equal(r.networkAttempts + h.networkAttempts, 0);
});

test('a second client editing an existing choice stops stale selection writes and incremental checks', async () => {
  const job = jobFor(520), initial = await setup(job);
  initial.plugin.selected.add(article(2).id);
  await initial.plugin.selectionChanged();
  const a = await setup(job, [...initial.files]), b = await setup(job, [...initial.files]);
  b.plugin.selected.add(article(9).id);
  await b.plugin.selectionChanged();
  a.files.set(selectionPath(manifest), b.files.get(selectionPath(manifest)));
  a.plugin.selected.add(article(18).id);
  await a.plugin.selectionChanged();
  assert.match(a.plugin.status, /重新载入/);
  let checks = 0;
  a.plugin.readHistory = async () => { checks++; };
  await a.plugin.checkUpdates();
  assert.equal(checks, 0);
  assert.deepEqual(a.writes, []);
  await a.view.reloadTask.onclick();
  assert.deepEqual([...a.plugin.selected], [article(9).id, article(2).id]);
  assert.equal(a.networkAttempts + b.networkAttempts, 0);
});
