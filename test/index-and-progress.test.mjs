import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveIndex, validNotePath } from '../src/archive-index.mjs';
import { enumerateHistory } from '../src/core.mjs';
import { progressPath, refreshPath, selectionPath } from '../src/catalog-storage.mjs';
import { setup, index, manifest, jobFor, page, article, notePath, fail } from '../test-support/archive-fixtures.mjs';

function knownPage(h) {
  h.plugin.readHistory = async (_, __, onPage) => enumerateHistory({
    firstPage: page(0, h.plugin.catalog.job.articles.slice(0, 10)), onPage,
  });
}

test('unmanaged index, edited legacy rows and imitation headings are protected on every write path', async () => {
  const job = jobFor(3);
  for (const manual of ['我的笔记', '', archiveIndex(job).replace('测试文章 2', '手动加入的批注')]) {
    const h = await setup(job, [[index, manual]]);
    h.plugin.selected.add(article(3).id);
    await h.plugin.saveSelected();
    assert.equal(h.files.get(index), manual);
    assert.ok(h.files.has(notePath(article(3))));
    assert.match(h.view.indexSummary.textContent, /已保留原文件/);
    await h.plugin.checkIntegrity();
    const writes = h.writes.length;
    await h.plugin.rebuildIndex();
    assert.equal(h.writes.length, writes);
    assert.equal(h.files.get(index), manual);
    assert.equal(h.networkAttempts, 0);
  }
});

test('migration verifies the previous ledger, backs up and preserves hand-written notes through rebuild and increment', async () => {
  const job = jobFor(4);
  const suffix = '\r\n## 手写批注\r\n  中文 ✅\r\n';
  const old = archiveIndex(job).replace(/\n/g, '\r\n') + suffix;
  const h = await setup(job, [[index, old]]);
  h.plugin.selected.add(article(3).id);
  await h.plugin.saveSelected();
  const updated = h.files.get(index);
  assert.ok(updated.includes('wechat-history-archive:start'));
  assert.ok(updated.endsWith(suffix));
  assert.ok([...h.files].some(([p, content]) => p.endsWith('.bak') && content === old));
  const prefix = '---\r\ntags: [我的索引]\r\n---\r\n';
  h.files.set(index, prefix + updated);
  const before = h.files.get(index);
  knownPage(h);
  await h.plugin.checkUpdates();
  assert.equal(h.files.get(index), before);
  h.files.delete(notePath(article(3)));
  await h.plugin.checkIntegrity();
  await h.view.rebuild.onclick();
  assert.equal(h.files.get(index), before);
  await h.view.preview.confirm.onclick();
  assert.ok(h.files.get(index).startsWith(prefix));
  assert.ok(h.files.get(index).endsWith(suffix));
  assert.ok(h.files.get(index).includes('笔记缺失'));
  assert.ok([...h.files].some(([p, content]) => p.endsWith('.bak') && content === before));
  h.plugin.readHistory = async (_, __, onPage) => enumerateHistory({ firstPage: page(0, jobFor(5).articles, true), onPage });
  await h.plugin.checkUpdates();
  assert.ok(h.files.get(index).startsWith(prefix));
  assert.ok(h.files.get(index).endsWith(suffix));
  assert.match(h.files.get(index), /增量检查发现 1 篇/);
});

test('changes inside managed text or during the final atomic write never lose an edit', async () => {
  for (const race of [false, true]) {
    const job = jobFor(4), h = await setup(job);
    h.plugin.selected.add(article(1).id);
    await h.plugin.saveSelected();
    const edited = h.files.get(index).replace('测试文章 4', '私人修改');
    if (race) {
      const process = h.vault.process.bind(h.vault);
      h.vault.process = async (file, update) => { h.files.set(index, edited); return process(file, update); };
    } else h.files.set(index, edited);
    h.plugin.selected.add(article(2).id);
    await h.plugin.saveSelected();
    assert.equal(h.files.get(index), edited);
    assert.match(h.plugin.catalog.indexWarning, /已保留原文件/);
  }
});

test('index links allow safe subfolders but reject absolute paths, hidden segments and traversal', () => {
  for (const path of ['/外部.md', '外部/../a.md', 'C:/a.md', 'a\\\\b.md', '.obsidian/private.md', '分类//a.md', 'a.md\nb.md']) {
    assert.equal(validNotePath(path), false);
  }
  const job = jobFor(1);
  job.results = [{ id: article(1).id, status: 'saved', file: '选题/归档 (私).md', duplicateFiles: ['../私密.md'] }];
  const text = archiveIndex(job);
  assert.match(text, /%E9%80%89%E9%A2%98\/%E5%BD%92%E6%A1%A3%20%28%E7%A7%81%29.md/);
  assert.ok(!text.includes('私密.md'));
});

test('5k progress survives restart; no-op and single save do not rewrite a full ledger or index, explicit refresh compacts', async () => {
  const job = jobFor(5000);
  job.lastIncrement = { ids: [article(1).id, article(3).id] };
  const oldIndex = archiveIndex(job);
  const h = await setup(job, [[index, oldIndex]]);
  const raw = h.files.get(manifest);
  knownPage(h);
  await h.plugin.checkUpdates();
  h.plugin.selected.add(article(1).id);
  await h.plugin.selectionChanged();
  await h.plugin.saveSelected();
  h.plugin.selected.add(article(2).id);
  await h.plugin.selectionChanged();
  assert.equal(h.files.get(manifest), raw);
  assert.equal(h.files.get(index), oldIndex);
  assert.equal(h.writes.includes(index) || h.writes.includes(manifest), false);
  assert.ok(h.files.get(progressPath(manifest)).length < 2048);
  const reopened = await setup(job, [...h.files]);
  assert.deepEqual([...reopened.plugin.selected], [article(2).id]);
  assert.equal(reopened.plugin.catalog.job.lastIncrement.ids.length, 0);
  assert.deepEqual([...reopened.plugin.catalog.job.pendingNewIds], [article(3).id]);
  assert.equal(reopened.plugin.savedIds.size, 1);
  assert.equal(reopened.view.rebuild.hidden, false);
  await reopened.plugin.rebuildIndex();
  assert.match(reopened.files.get(index), /已保存文字 \*\*1 条/);
  assert.equal(JSON.parse(reopened.files.get(manifest)).results.length, 1);
  const again = await setup(job, [...reopened.files]);
  assert.ok(!again.plugin.catalog.job.indexPending);
  assert.deepEqual([...again.plugin.selected], [article(2).id]);
  assert.equal(again.networkAttempts, 0);
});

test('active partial and staged 5k scans isolate tiny selection records and preserve the old snapshot', async () => {
  for (const staged of [false, true]) {
    const job = jobFor(5010);
    const h = await setup(staged ? job : null);
    const p = h.plugin;
    let snapshot, bytes = 0;
    const path = selectionPath(staged ? refreshPath(manifest) : manifest);
    p.readHistory = async (_, __, onPage) => enumerateHistory({
      firstPage: page(0, job.articles.slice(0, 5000)), onPage,
      fetchPage: async () => {
        const prior = h.files.get(manifest);
        const writes = h.writes.length;
        for (const a of job.articles.slice(0, 10)) {
          p.selected.add(a.id);
          await p.selectionChanged();
          bytes += Buffer.byteLength(h.files.get(path));
        }
        assert.deepEqual(h.writes.slice(writes), Array(10).fill(path));
        assert.equal(h.files.get(manifest), prior);
        snapshot = new Map(h.files);
        throw fail('PAGE_LIMIT');
      },
    });
    await p.fetchCatalog();
    assert.ok(bytes > 0 && bytes < 10240);
    assert.equal(p.selected.size, 10);
    const restarted = await setup(job, [...h.files]);
    assert.equal(restarted.plugin.selected.size, 10);
    assert.equal(restarted.networkAttempts, 0);
    const interrupted = await setup(job, [...snapshot]);
    assert.equal(interrupted.plugin.catalog.job.articles.length, staged ? 5010 : 5000);
    assert.equal(interrupted.plugin.selected.size, 10);
    await interrupted.view.clearSelection.onclick();
    const cleared = await setup(job, [...interrupted.files]);
    assert.equal(cleared.plugin.selected.size, 0, 'newer main-task choices beat the interrupted draft');
  }
});

test('a concurrent progress update is protected before any new body request', async () => {
  const job = jobFor(5000), h = await setup(job);
  knownPage(h);
  await h.plugin.checkUpdates();
  const path = progressPath(manifest);
  const changed = JSON.stringify({ ...JSON.parse(h.files.get(path)), revision: 'newer-revision' });
  h.files.set(path, changed);
  h.plugin.selected.add(article(2).id);
  await h.plugin.saveSelected();
  assert.deepEqual(h.requests, []);
  assert.equal(h.files.get(path), changed);
  assert.equal(h.networkAttempts, 0);
});
test('a deferred legacy index still migrates after compaction and restart, unless the verified prefix changed', async () => {
  const job = jobFor(5000);
  const oldIndex = archiveIndex(job).replace(/\n/g, '\r\n');
  const original = oldIndex + '\r\n## 仅供自己阅读\r\n批注不能写进任务记录。';
  const entries = job.articles.slice(0, 500);
  const h = await setup(job, [[index, original], ...entries.map(a => [notePath(a), '---\narticle_id: "' + a.id + '"\n---\n我的笔记'])]);
  h.plugin.selected = new Set(entries.map(a => a.id));
  await h.plugin.saveSelected();
  const compacted = h.files.get(manifest);
  assert.equal(JSON.parse(compacted).results.length, 500);
  assert.equal(JSON.parse(compacted).legacyIndexProof.chars, oldIndex.length);
  assert.ok(!compacted.includes('仅供自己阅读'));
  assert.equal(h.files.get(index), original);
  assert.equal(h.requests.length + h.networkAttempts, 0);

  for (const changed of [false, true]) {
    const current = (changed ? original.replace('测试文章 2', '手动修改 2') : original) + '\r\n新增批注';
    const r = await setup(job, [...h.files, [index, current]]);
    await r.plugin.rebuildIndex();
    if (changed) {
      assert.equal(r.files.get(index), current);
      assert.equal(r.files.get(manifest), compacted);
      assert.equal(r.writes.length, 0);
      assert.match(r.plugin.status, /已保留原文件/);
    } else {
      assert.match(r.files.get(index), /wechat-history-archive:start/);
      assert.ok(r.files.get(index).endsWith(current.slice(oldIndex.length)));
      assert.ok([...r.files].some(([path, data]) => path.endsWith('.bak') && data === current));
      assert.equal(JSON.parse(r.files.get(manifest)).legacyIndexProof, undefined);
    }
    assert.equal(r.requests.length + r.networkAttempts, 0);
  }
});
