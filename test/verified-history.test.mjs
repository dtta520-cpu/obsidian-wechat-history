import assert from 'node:assert/strict';
import test from 'node:test';
import { verifiedHistory } from '../src/verified-history.mjs';
import { setup, article, jobFor, page, manifest, index, fail } from '../test-support/archive-fixtures.mjs';

function feed(h, articles, calls, limit = 20) {
  h.plugin.readHistory = async (_, __, onPage, resume) => {
    const read = offset => {
      calls.push(offset);
      return page(offset, articles.slice(offset, offset + 10), offset + 10 >= articles.length);
    };
    return verifiedHistory({ firstPage: read(0), fetchPage: read, onPage, resume, maxPages: limit });
  };
}
test('deletion, insertion, seam permutation and missing anchor stop before advancing a saved offset', async () => {
  const job = jobFor(250);
  const h = await setup(null);
  feed(h, job.articles, []);
  await h.plugin.fetchCatalog();
  assert.equal(h.plugin.catalog.job.articles.length, 200);
  h.plugin.selected.add(article(100).id);
  h.plugin.catalog.pendingSelection.add(article(50).id);
  await h.plugin.selectionChanged();
  const previous = h.files.get(manifest);
  for (const change of ['deleted', 'inserted', 'swapped', 'no-signature']) {
    const snapshot = new Map(h.files);
    const rows = job.articles.slice();
    if (change === 'deleted') rows.shift();
    if (change === 'inserted') rows.unshift(article(251));
    if (change === 'swapped') [rows[195], rows[196]] = [rows[196], rows[195]];
    if (change === 'no-signature') {
      const partial = JSON.parse(previous);
      delete partial.pages.at(-1).signature;
      snapshot.set(manifest, JSON.stringify(partial));
    }
    const again = await setup(job, [...snapshot]);
    const calls = [];
    feed(again, rows, calls);
    await again.plugin.fetchCatalog();
    assert.equal(again.files.get(manifest), snapshot.get(manifest));
    assert.equal(again.files.get(index), snapshot.get(index));
    assert.match(again.plugin.status, /从头刷新/);
    assert.equal(again.plugin.catalog.job.endpointExhausted, false);
    assert.deepEqual([...again.plugin.selected], [article(100).id]);
    assert.deepEqual([...again.plugin.catalog.pendingSelection], [article(50).id]);
    assert.ok(calls.length <= 2 && !calls.includes(200));
    if (change === 'deleted') {
      feed(again, rows, []);
      await again.plugin.fetchCatalog({ restart: true });
      await again.plugin.fetchCatalog();
      assert.equal(again.plugin.catalog.job.endpointExhausted, true);
      assert.equal(again.plugin.catalog.job.articles.length, 249);
      assert.equal(again.plugin.catalogArticleIds.has(article(250).id), false);
      assert.equal(again.plugin.selected.has(article(50).id), true);
    }
    assert.equal(again.networkAttempts, 0);
  }
});

test('head and seam validation share the 20-page ceiling with new requests, including after a restart', async () => {
  const job = jobFor(400);
  const h = await setup(null);
  const calls = [];
  feed(h, job.articles, calls);
  await h.plugin.fetchCatalog();
  assert.equal(calls.length, 20);
  const again = await setup(job, [...h.files]);
  calls.length = 0;
  feed(again, job.articles, calls);
  await again.plugin.fetchCatalog();
  assert.deepEqual(calls, [0, 190, ...Array.from({ length: 18 }, (_, i) => 200 + i * 10)]);
  assert.equal(again.plugin.catalog.job.articles.length, 380);
  assert.equal(again.plugin.catalog.job.endpointExhausted, false);
  calls.length = 0;
  await again.plugin.fetchCatalog();
  assert.deepEqual(calls, [0, 370, 380, 390]);
  assert.equal(again.plugin.catalogArticleIds.size, 400);
  assert.equal(again.plugin.catalog.job.pages.length, 40);
  assert.equal(again.networkAttempts, 0);
});

test('rate limits during seam validation leave both the marker and the previous directory intact', async () => {
  const h = await setup(null), rows = jobFor(250).articles;
  feed(h, rows, []);
  await h.plugin.fetchCatalog();
  const before = h.files.get(manifest);
  const calls = [];
  h.plugin.readHistory = async (_, __, onPage, resume) => verifiedHistory({
    firstPage: page(0, rows.slice(0, 10)), maxPages: 20, onPage, resume,
    fetchPage: async offset => { calls.push(offset); throw fail('RATE_LIMITED'); },
  });
  await h.plugin.fetchCatalog();
  await h.plugin.fetchCatalog();
  assert.deepEqual(calls, [190]);
  assert.equal(h.files.get(manifest), before);
  assert.ok(h.settings.pausedUntil > Date.now());
  assert.equal(h.networkAttempts, 0);
});
