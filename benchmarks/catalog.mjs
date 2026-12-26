// Run after a fresh build via npm run benchmark. Synthetic inputs only.
// The harness denies HTTPS, supplies no credentials and uses an in-memory vault.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import '../test-support/offline.mjs';
import { enumerateHistory, fingerprint } from '../src/core.mjs';
import { verifiedHistory } from '../src/verified-history.mjs';
import { imageKey } from '../src/retry-images.mjs';
import { archiveIndex } from '../src/archive-index.mjs';
import { setup, jobFor, page, body, base, index, manifest, notePath, noteText } from '../test-support/archive-fixtures.mjs';

const count = Number(process.argv[2] ?? 50_000);
assert.ok([50_000, 100_000].includes(count), 'Expected a 50k or 100k benchmark');
const now = () => performance.now();
const ms = start => +(now() - start).toFixed(2);
const log = result => console.log(JSON.stringify(result));
const summarize = samples => {
  const sorted = samples.sort((a, b) => a - b);
  const pct = n => +sorted[Math.ceil(n * sorted.length) - 1].toFixed(3);
  return { samples: samples.length, p50: pct(.5), p95: pct(.95), max: pct(1) };
};

function track(plugin) {
  const { vault } = plugin.app;
  const result = { calls: 0, bytes: 0, ledgers: 0, indexes: 0 };
  for (const method of ['create', 'modify']) {
    const original = vault[method];
    vault[method] = async (file, content) => {
      const path = file.path ?? file;
      result.calls++; result.bytes += Buffer.byteLength(content);
      if (path === manifest) result.ledgers++;
      if (path.endsWith('索引.md')) result.indexes++;
      return original.call(vault, file, content);
    };
  }
  return result;
}

async function interact(size) {
  const job = jobFor(size);
  const start = now();
  const h = await setup(job, [], { open: false });
  const restoreMs = ms(start);
  const p = h.plugin;
  const opening = now();
  await p.open();
  const openMs = ms(opening);
  const view = h.leaves[0].view;
  const rows = view.rowControls.length, elements = view.articleList.querySelectorAll('*').length;
  assert.ok(rows > 0 && rows < 30 && elements < 220);
  const writes = track(p);
  let rowVisits = 0;
  const state = p.articleState.bind(p);
  p.articleState = a => { rowVisits++; return state(a); };
  const click = now();
  for (let i = 0; i < 10; i++) {
    const { checkbox } = view.rowControls[i];
    checkbox.checked = true; await checkbox.onchange();
  }
  const clicksMs = ms(click);
  assert.equal(p.selected.size, 10);
  assert.ok(writes.bytes < 10 * 1024);
  assert.equal(writes.ledgers, 0);
  assert.ok(rowVisits < 300);
  log({ phase: 'panel', count: size, restoreMs, openMs, rows, elements, clicks: 10, clicksMs,
    writes, rowVisits, network: h.networkAttempts });
  if (size !== count) return;
  const samples = [];
  for (let i = 1; i <= 250; i++) {
    const index = Math.floor((count - 1) * i / 250);
    const scroll = now();
    view.articleList.scrollTop = index * 86;
    view.list.render();
    samples.push(now() - scroll);
    assert.ok(view.rowControls.some(row => row.index === index));
    assert.ok(view.list.controls.size <= rows);
  }
  view.articleList.scrollTop = 0; view.list.render();
  assert.ok(view.rowControls.slice(0, 10).every(row => row.checkbox.checked));
  const selected = now();
  view.chooseStatus('selected');
  const selectedMs = ms(selected);
  assert.equal(view.visibleArticles().length, 10);
  view.reset.onclick();
  const search = now();
  view.search.value = '测试文章 499'; view.search.oninput();
  const coldQueryMs = ms(search);
  assert.equal(view.visibleArticles().length, 111);
  const filters = [];
  for (let i = 1; i <= 40; i++) {
    const filter = now();
    view.search.value = '测试文章 ' + i;
    view.from.value = '2026-11-07'; view.to.value = '2026-11-07'; view.search.oninput();
    filters.push(now() - filter);
    assert.ok(view.visibleArticles().length > 0);
  }
  view.reset.onclick();
  const all = now();
  await view.selectAll.onclick();
  const selectAllMs = ms(all);
  assert.equal(p.selected.size, count);
  assert.equal(h.networkAttempts, 0);
  assert.equal(h.requests.length + h.images.length, 0);
  log({ phase: 'interaction', count, scrollMs: summarize(samples), selectedMs, coldQueryMs,
    combinedFiltersMs: summarize(filters), selectAllMs, network: h.networkAttempts });
  // Exercise the unmodified production batch loop on a full selection. Only
  // mocked HTML is returned and an actual HTTPS call is a test failure.
  const batchWrites = track(p);
  const planning = now();
  view.saveButton.onclick();
  const previewMs = ms(planning);
  assert.equal(view.preview.plan.batch.length, 10);
  assert.equal(view.preview.plan.remaining, count - 10);
  assert.equal(h.requests.length, 0);
  const saving = now();
  await view.preview.confirm.onclick();
  const firstBatchMs = ms(saving);
  assert.equal(h.requests.length, 10);
  assert.equal(batchWrites.ledgers + batchWrites.indexes, 0);
  assert.equal(p.selected.size, count - 10);
  const reopened = await setup(job, [...h.files], { open: false });
  assert.equal(reopened.plugin.selected.size, count - 10);
  assert.equal(reopened.plugin.savedIds.size, 10);
  assert.equal(reopened.networkAttempts + h.networkAttempts, 0);
  log({ phase: 'manualBatch', count, previewMs, firstBatchMs, mockBodies: h.requests.length,
    remainingAfterRestart: reopened.plugin.selected.size, writes: batchWrites, network: h.networkAttempts });
}

async function changedOnly() {
  const job = jobFor(count);
  const initialIndex = archiveIndex(job);
  const h = await setup(job, [[index, initialIndex]]);
  const p = h.plugin;
  p.readHistory = async (_, __, onPage) => enumerateHistory({
    firstPage: page(0, job.articles.slice(0, 10)), onPage,
  });
  const ledger = h.files.get(manifest);
  const check = track(p);
  const start = now();
  await p.checkUpdates();
  const emptyCheckMs = ms(start), emptyCheckBytes = check.bytes;
  assert.equal(p.catalog.job.lastIncrement.ids.length, 0);
  p.selected.add(job.articles[0].id);
  await p.selectionChanged();
  const one = track(p);
  const saving = now();
  await p.saveSelected();
  const saveOneMs = ms(saving);
  assert.equal(h.files.get(index), initialIndex);
  assert.equal(h.files.get(manifest), ledger);
  assert.equal(p.savedIds.size, 1);
  assert.equal(h.requests.length, 1);
  assert.equal(h.networkAttempts, 0);
  assert.ok(emptyCheckBytes < 1024 && one.bytes < 10 * 1024);
  log({ phase: 'changedOnly', count, emptyCheckMs, emptyCheckBytes, saveOneMs, saveOneBytes: one.bytes,
    fullLedgerWrites: check.ledgers, indexWrites: check.indexes, network: h.networkAttempts });
}

async function pagination(size) {
  const h = await setup(null);
  const p = h.plugin, entries = jobFor(size).articles;
  const writes = track(p);
  // Exercise all page callbacks without making requests. This test provider
  // contains no real client. The product's manual action limit stays at 20.
  const localPage = offset => page(offset, entries.slice(offset, offset + 10), offset + 10 >= size);
  p.readHistory = async (_, __, onPage) => enumerateHistory({
    firstPage: localPage(0), fetchPage: localPage, maxPages: size / 10, onPage,
  });
  const start = now();
  await p.fetchCatalog();
  const totalMs = ms(start);
  const job = JSON.parse(h.files.get(manifest));
  assert.equal(job.endpointExhausted, true);
  assert.equal(job.pages.length, size / 10);
  assert.equal(job.articles.length, size);
  assert.equal(h.view.visibleArticles().length, size);
  assert.ok(writes.ledgers < 50 && writes.indexes <= 2);
  assert.equal(h.networkAttempts, 0);
  log({ phase: 'localPages', count: size, pages: job.pages.length, totalMs, writes, network: h.networkAttempts });
}

async function resumeLastBatch() {
  const job = jobFor(count);
  const offset = count - 180;
  const all = job.articles.slice(), last = job.articles.splice(offset);
  job.selection.ids = [job.articles[23].id, job.articles.at(-1).id];
  job.pendingSelectionIds = [last[0].id];
  job.endpointExhausted = false;
  job.pages = Array.from({ length: offset / 10 }, (_, i) => ({
    offset: i * 10, nextOffset: i * 10 + 10, messageCount: 10, articleCount: 10, unresolved: 0, canContinue: true,
    signature: fingerprint(all.slice(i * 10, i * 10 + 10).map(a => a.id).join('\n')),
  }));
  const h = await setup(job);
  const writes = track(h.plugin), offsets = [];
  let tenLiveMs, tenLiveBytes;
  const localPage = position => {
    offsets.push(position);
    return page(position, all.slice(position, position + 10), position + 10 === count);
  };
  const readPage = async offsetToRead => {
    if (offsetToRead === offset + 10) {
      const before = writes.bytes;
      const start = now();
      for (let i = 0; i < 10; i++) {
        h.plugin.selected.add(all[i].id);
        await h.plugin.selectionChanged();
      }
      tenLiveMs = ms(start);
      tenLiveBytes = writes.bytes - before;
    }
    return localPage(offsetToRead);
  };
  h.plugin.readHistory = async (_, __, onPage, resume) => verifiedHistory({
    firstPage: localPage(0), resume,
    fetchPage: readPage, maxPages: 20, onPage,
  });
  const start = now();
  await h.plugin.fetchCatalog();
  const totalMs = ms(start);
  assert.equal(h.plugin.catalog.job.endpointExhausted, true);
  assert.equal(h.view.visibleArticles().length, count);
  assert.equal(h.plugin.selected.size, 13);
  assert.ok(tenLiveBytes > 0 && tenLiveBytes < 10 * 1024);
  assert.equal(JSON.parse(h.files.get(manifest)).selection.ids.length, 13);
  assert.equal(h.plugin.catalog.pendingSelection.size, 0);
  assert.deepEqual(offsets, [0, offset - 10, ...Array.from({ length: 18 }, (_, i) => offset + i * 10)]);
  assert.equal(h.networkAttempts, 0);
  log({ phase: 'resume', prior: offset, count, pages: offsets.length, totalMs, tenLiveMs, tenLiveBytes, writes, network: h.networkAttempts });
}

async function convertAndInspect() {
  const job = jobFor(count);
  const h = await setup(job);
  const p = h.plugin;
  const url = 'https://mmbiz.qpic.cn/synthetic/shared';
  const shared = imageKey(url) + '.png';
  const lookup = {}, images = p.createImages();
  let batch;
  const start = now();
  // Supply the HTML directly. This isolates conversion, deduplication and note
  // creation. No network latency, ledger scheduling or disk I/O is measured.
  for (const [i, article] of job.articles.entries()) {
    if (i % 10 === 0) batch = p.newBatch();
    const img = '<img data-src="' + url + '">';
    const html = body('<p>第 ' + (i + 1) + ' 篇本地合成的测试文章，包含两个相同的图片引用。</p>' + img + img);
    const result = await p.saveArticleFile({ base, account: job.account, article, images, downloadImages: true,
      html, lookup, batch });
    assert.equal(result.status, 'saved');
    assert.equal(result.imagesSaved, 1);
    assert.ok(h.files.get(notePath(article)).includes(article.id));
    if (i % 250 === 249) await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(h.images.length, 1);
  assert.equal(h.requests.length, 0);
  assert.equal(h.networkAttempts, 0);
  const imagePath = base + '/附件/' + shared;
  assert.equal(h.writes.filter(path => path === imagePath).length, 1);
  log({ phase: 'htmlToNotes', count, totalMs: ms(start), embeds: count * 2, mockImages: h.images.length,
    network: h.networkAttempts });
  // Remove one shared attachment, add a duplicate and rename a file in the
  // in-memory vault. A single missing file should affect all notes.
  h.files.delete(imagePath);
  h.files.set(base + '/副本.md', noteText(job.articles[0]));
  const oldPath = notePath(job.articles[1]);
  h.files.set(base + '/新文件名.md', h.files.get(oldPath));
  h.files.delete(oldPath);
  const before = h.writes.length;
  let reads = 0;
  const read = h.vault.read.bind(h.vault);
  h.vault.read = async file => { reads++; return read(file); };
  const checking = now();
  await p.checkIntegrity();
  const checkMs = ms(checking);
  const audit = p.catalog.audit;
  assert.equal(p.savedIds.size, count);
  assert.equal(audit.duplicates, 1); assert.equal(audit.renamed, 1);
  assert.equal(audit.missingImages, 1); assert.equal(audit.affected, count);
  assert.equal(reads, count + 1); assert.equal(h.writes.length, before);
  assert.equal(h.images.length, 1); assert.equal(h.requests.length, 0);
  assert.equal(h.networkAttempts, 0);
  log({ phase: 'integrity', count, checkMs, reads, writes: h.writes.length - before, missingImages: audit.missingImages,
    affected: audit.affected, duplicates: audit.duplicates, renamed: audit.renamed, network: h.networkAttempts });
  // Reuse of existing notes is local, so it must not use the HTTP budget.
  p.selected = new Set(job.articles.map(a => a.id));
  const writes = track(p);
  const reuse = now();
  await p.saveSelected();
  const reuseMs = ms(reuse);
  assert.equal(p.completed, count); assert.equal(p.selected.size, 0);
  assert.equal(h.images.length, 1); assert.equal(h.requests.length, 0);
  assert.equal(h.networkAttempts, 0);
  assert.equal(h.writes.length - before, writes.calls);
  log({ phase: 'reuse', count, reuseMs, writes, network: h.networkAttempts });
  const cached = new Map([...p.catalog.resultsById.values()].map(r => [base + '/' + r.file, { frontmatter: { article_id: r.id } }]));
  for (const warm of [false, true]) {
    if (warm) h.app.metadataCache = { getFileCache: file => cached.get(file.path) };
    p.clearCatalog();
    // Measure each restart with the previous view released. Otherwise a GC
    // cycle for the preceding 100k-note fixture can land in just one sample.
    globalThis.gc?.();
    reads = 0;
    const beforeRestore = h.writes.length;
    const loading = now();
    await p.restoreCatalog();
    const elapsedMs = ms(loading);
    assert.equal(p.savedIds.size, count);
    assert.equal(p.selected.size, 0);
    assert.equal(h.writes.length, beforeRestore);
    assert.equal(reads, warm ? 2 : count + 2);
    assert.equal(h.networkAttempts, 0);
    log({ phase: warm ? 'restoreWithCache' : 'restoreWithoutCache', count, elapsedMs, reads, network: h.networkAttempts });
  }
}

log({ node: process.version, platform: process.platform, arch: process.arch, count, network: 'disabled' });
for (const phase of [() => interact(12000), () => interact(count), () => pagination(1000),
  () => pagination(2000), () => pagination(count), changedOnly, resumeLastBatch, convertAndInspect]) {
  globalThis.gc?.();
  await phase();
}
log({ peakRssMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1), passed: true });
