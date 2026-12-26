// Run after a fresh build. Only the offline harness may supply article HTML.
// Report UTF-8 payloads separately for settings, queue files, task data and notes.
import '../test-support/offline.mjs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setup, article, jobFor, base, notePath, noteText } from '../test-support/archive-fixtures.mjs';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { progressPath } from '../src/catalog-storage.mjs';
import { archiveIndex } from '../src/archive-index.mjs';
import { fingerprint } from '../src/core.mjs';

const count = Number(process.argv[2]);
assert.ok([50_000, 100_000].includes(count));
const ledger = base + '/单篇归档记录.json';
const index = base + '/单篇归档索引.md';
const links = (first, n) => Array.from({ length: n }, (_, i) => article(first + i).url).join('\n');
const elapsed = start => +(performance.now() - start).toFixed(2);
const log = data => console.log(JSON.stringify({ ...data, count, network: 0 }));

function track(h) {
  const bytes = { settings: 0, queue: 0, record: 0, progress: 0, index: 0, notes: 0 };
  const save = h.plugin.saveData.bind(h.plugin);
  h.plugin.saveData = async data => {
    bytes.settings += Buffer.byteLength(JSON.stringify(data));
    await save(data);
  };
  const adapter = h.vault.adapter;
  const write = adapter.write.bind(adapter);
  adapter.write = async (path, text) => { bytes.queue += Buffer.byteLength(text); return write(path, text); };
  for (const method of ['create', 'modify']) {
    const original = h.vault[method].bind(h.vault);
    h.vault[method] = async (file, text) => {
      const path = file.path ?? file;
      const key = path === ledger ? 'record' : path === progressPath(ledger) ? 'progress'
        : path === index ? 'index' : 'notes';
      bytes[key] += Buffer.byteLength(text);
      return original(file, text);
    };
  }
  return () => {
    const sample = { ...bytes };
    for (const key of Object.keys(bytes)) bytes[key] = 0;
    return sample;
  };
}

async function queue() {
  const h = await setup(null), panel = h.view.links;
  panel.toggle.onclick();
  const measure = track(h), text = links(1, count);
  const start = performance.now();
  await panel.analyze(text);
  const previewMs = elapsed(start);
  assert.equal(panel.selected.size, count);
  assert.equal(h.writes.length + h.requests.length, 0);
  panel.sizes[5].onclick();
  await panel.confirm.onclick();
  const first = measure();
  const next = performance.now();
  await panel.confirm.onclick();
  const batchMs = elapsed(next), second = measure();
  await h.plugin.saveSettings();
  const settingsChange = measure().settings;
  const remaining = h.settings.importQueue.count - h.settings.importQueue.offset;
  assert.equal(remaining, count - 10);
  assert.ok(first.queue > 0 && second.queue === 0 && second.settings < 1024 && settingsChange < 1024);
  assert.equal(h.requests.length, 10);
  const reload = performance.now();
  const restored = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  await restored.plugin.open();
  const resumed = restored.leaves[0].view.links;
  resumed.toggle.onclick();
  const restart = performance.now();
  await resumed.resume.onclick();
  const resumeMs = elapsed(restart), reloadAndResumeMs = elapsed(reload);
  assert.equal(resumed.selected.size, remaining);
  assert.ok(resumed.selected.has(article(11).id));
  assert.equal(restored.writes.length + h.networkAttempts + restored.networkAttempts, 0);
  log({ phase: 'importQueue', previewMs, batchMs, first, second, settingsChange, remaining, resumeMs, reloadAndResumeMs });
}

async function append() {
  const job = jobFor(count);
  job.scope = { type: 'single' };
  job.endpointExhausted = false;
  const files = job.articles.map(a => [notePath(a), noteText(a)]);
  job.results = job.articles.map((a, i) => ({ id: a.id, status: 'saved',
    file: files[i][0].slice(base.length + 1), warnings: [], imagesSaved: 0 }));
  // Mimic an existing 0.8 managed snapshot, including the ownership marker.
  const generated = archiveIndex(job);
  const snapshot = '<!-- wechat-history-archive:start ' + fingerprint(generated) + ' -->\n'
    + generated + '<!-- wechat-history-archive:end -->\n\n## 我的批注\n\n';
  files.push([ledger, JSON.stringify(job)], [index, snapshot]);
  const h = await setup(null, files, { platform: 'darwin' }), panel = h.view.links;
  panel.toggle.onclick();
  async function add(first) {
    await panel.analyze(links(first, 5));
    assert.equal(panel.selected.size, 5);
    panel.sizes[5].onclick();
    await panel.confirm.onclick();
  }
  const original = h.files.get(ledger), originalIndex = h.files.get(index);
  assert.equal(JSON.parse(original).articles.length, count);
  assert.match(originalIndex.slice(0, 100), /wechat-history-archive:start/);
  const measure = track(h), start = performance.now();
  await add(count + 1);
  const appendMs = elapsed(start), bytes = measure();
  assert.equal(h.requests.length, 5);
  assert.equal(h.files.get(index), originalIndex);
  assert.equal(h.files.get(ledger), original);
  assert.equal(bytes.index + bytes.record, 0);
  assert.ok(bytes.progress > 0 && bytes.progress + bytes.settings + bytes.queue < 100 * 1024);
  const r = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  const restored = await r.plugin.readJob(ledger);
  assert.equal(restored.articles.length, count + 5);
  assert.equal(restored.results.length, count + 5);
  assert.ok(restored.indexPending);
  const preview = await r.plugin.open().then(() => r.leaves[0].view.links);
  preview.toggle.onclick();
  await preview.analyze(links(count + 1, 5));
  assert.equal(preview.selected.size, 0);
  assert.equal(r.writes.length + h.networkAttempts + r.networkAttempts, 0);
  log({ phase: 'singleAppend', appendMs, bytes, restored: restored.articles.length,
    originalLedger: Buffer.byteLength(original), originalIndex: Buffer.byteLength(originalIndex) });
}
await queue();
globalThis.gc?.();
await append();
