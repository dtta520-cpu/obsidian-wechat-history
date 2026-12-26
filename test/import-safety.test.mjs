import test from 'node:test';
import assert from 'node:assert/strict';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { setup, jobFor, root, base, article, notePath, noteText, body, fail } from '../test-support/archive-fixtures.mjs';

const linksFor = n => Array.from({ length: n }, (_, i) => article(i + 1).url);
const queueFiles = h => [...h.files.keys()].filter(name => name.includes('/import-'));
const open = async h => {
  await h.plugin.open();
  const links = h.leaves[0].view.links;
  links.toggle.onclick();
  return links;
};

test('an old import preview skips a single saved after parsing without broadening the five confirmed IDs', async () => {
  const h = await setup(jobFor(8), [], { platform: 'darwin' });
  const links = await open(h);
  const urls = linksFor(8);
  await links.analyze(urls.join('\n'));
  links.sizes[5].onclick();
  await h.plugin.saveSingleArticle();
  assert.deepEqual(h.requests, urls.slice(0, 1));
  const path = h.plugin.lastSingleFile;
  const edited = h.files.get(path) + '\n个人笔记';
  h.files.set(path, edited);
  await links.confirm.onclick();
  assert.deepEqual(h.requests, urls.slice(0, 5));
  assert.equal(h.files.get(path), edited);
  assert.equal(links.selected.size, 3);
  assert.deepEqual(h.settings.importQueue.urls, urls.slice(5));
  assert.equal(h.networkAttempts, 0);
});

test('YAML IDs, including renamed notes with no JSON ledger, prevent duplicate requests before and after preview', async () => {
  const folder = base + '/已整理';
  const a = article(1), b = article(2), c = article(3);
  const h = await setup(null, [[folder, null], [folder + '/自定义笔记.md', noteText(a)], [notePath(c), noteText(article(4))]]);
  const links = await open(h);
  await links.analyze(linksFor(3).join('\n'));
  assert.equal(links.selected.size, 2);
  h.files.set(notePath(b), noteText(b));
  await links.confirm.onclick();
  assert.deepEqual(h.requests, [c.url]);
  assert.equal(h.files.get(notePath(c)), noteText(article(4)));
  assert.equal(h.files.get(notePath(b)), noteText(b));
  assert.equal(h.networkAttempts, 0);
});

test('stopping a large paste during parsing leaves the last approved queue untouched', async () => {
  const h = await setup(null);
  const links = await open(h);
  await links.analyze(linksFor(600).join('\n'));
  links.sizes[5].onclick();
  await links.confirm.onclick();
  const prior = structuredClone(h.settings), files = new Map(h.files), writes = h.writes.length;
  let checks = 0;
  const check = h.plugin.checkStop.bind(h.plugin);
  h.plugin.checkStop = () => {
    if (++checks === 2) h.plugin.stopping = true;
    check();
  };
  await links.analyze(linksFor(2000).join('\n'));
  assert.equal(checks, 2);
  assert.equal(links.data, null);
  assert.equal(h.plugin.running, false);
  assert.deepEqual(h.settings, prior);
  assert.deepEqual(h.files, files);
  assert.equal(h.writes.length, writes);
  assert.equal(h.requests.length, 5);
  assert.equal(h.networkAttempts, 0);
});

test('a large offline preview with a few local notes reads their IDs once and ignores stale filename hints', async () => {
  const a = article(1001), b = article(1099), old = article(1010);
  const h = await setup(null, [[notePath(a), noteText(a)], [notePath(old), noteText(b)]]);
  const links = await open(h);
  let reads = 0;
  const read = h.vault.read.bind(h.vault);
  h.vault.read = async file => {
    if (file.path.endsWith('.md')) reads++;
    return read(file);
  };
  await links.analyze(linksFor(2000).join('\n'));
  assert.equal(links.selected.size, 1998);
  assert.ok(!links.selected.has(a.id) && !links.selected.has(b.id) && links.selected.has(old.id));
  assert.equal(reads, 2);
  assert.equal(h.requests.length + h.networkAttempts + h.writes.length, 0);
});

test('a public short alias resolved after preview is skipped, and unverified short links still need manual approval', async () => {
  const h = await setup(null), links = await open(h);
  const short = 'https://mp.weixin.qq.com/s/public-short';
  await links.analyze(short);
  const a = { ...article(7), url: short };
  const job = jobFor(1);
  job.articles = [a];
  h.files.set(base + '/归档记录.json', JSON.stringify(job));
  h.files.set(notePath(a), noteText(a));
  await links.confirm.onclick();
  assert.equal(links.selected.size, 0);
  assert.equal(h.requests.length + h.networkAttempts, 0);
  assert.equal(h.writes.length, 0);
});

test('large confirmed queues write sanitized links once, advance a cursor, then resume offline and clear only their own file', async () => {
  const h = await setup(null);
  const links = await open(h);
  const urls = linksFor(600);
  await links.analyze(urls.map(url => '私人消息 ' + url + '&key=FAKE_SESSION').join('\n'));
  assert.deepEqual(h.writes, []);
  links.sizes[5].onclick();
  await links.confirm.onclick();
  const [queue] = queueFiles(h), initial = h.files.get(queue);
  assert.match(queue, /^\.obsidian\/plugins\/wechat-history-archive\/import-[a-f0-9]{32}\.json$/);
  assert.equal(h.settings.importQueue.urls, undefined);
  assert.equal(h.settings.importQueue.offset, 5);
  assert.doesNotMatch(JSON.stringify([initial, h.settings]), /私人消息|FAKE_SESSION/);
  await links.confirm.onclick();
  await h.plugin.saveSettings();
  assert.equal(h.settings.importQueue.offset, 10);
  assert.equal(h.settings.importQueue.count, 600);
  assert.equal(h.files.get(queue), initial);
  assert.equal(h.writes.filter(path => path === queue).length, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(h.settings)) < 1024);
  assert.deepEqual(h.requests, urls.slice(0, 10));
  const r = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  const resumed = await open(r);
  const calls = [];
  r.plugin.createHttp = () => ({ get: async url => { calls.push(url); return { body: body() }; } });
  await resumed.resume.onclick();
  assert.equal(resumed.selected.size, 590);
  assert.equal(calls.length, 0);
  assert.deepEqual(r.writes, []);
  await resumed.confirm.onclick();
  assert.deepEqual(calls, urls.slice(10, 20));
  assert.equal(r.settings.importQueue.offset, 20);
  assert.equal(queueFiles(r).length, 1);
  const records = new Map(r.files);
  records.delete(queue);
  await resumed.forget.onclick();
  assert.equal(r.settings.importQueue, undefined);
  assert.deepEqual(r.files, records);
  assert.equal(r.networkAttempts + h.networkAttempts, 0);
});

test('0.8 inline migration keeps cooldown, short links and pending IDs without retaining session fields or triggering requests', async () => {
  const urls = linksFor(550);
  const old = { outputFolder: root, pausedUntil: Date.now() + 3600000,
    importQueue: { root, urls: [...urls.map(url => url + '&pass_ticket=FAKE_TOKEN'), 'https://mp.weixin.qq.com/s/demo?key=FAKE'] } };
  const h = await pluginHarness({ settings: old });
  assert.equal(h.settings.importQueue.count, 551);
  assert.equal(h.settings.importQueue.offset, 0);
  assert.equal(h.settings.pausedUntil, old.pausedUntil);
  assert.doesNotMatch(JSON.stringify([h.settings, ...h.files]), /FAKE/);
  const links = await open(h);
  await links.resume.onclick();
  assert.equal(links.selected.size, 551);
  assert.equal(links.confirm.disabled, true);
  await links.confirm.onclick();
  assert.equal(h.networkAttempts, 0);
  h.plugin.onunload();
});

test('a missing or edited queue cannot be resumed or mistaken for content the plugin can remove', async () => {
  const h = await pluginHarness({ settings: { importQueue: { root, urls: linksFor(510) } } });
  const [path] = queueFiles(h);
  for (const changed of [undefined, '手写文档']) {
    const files = new Map(h.files);
    if (changed) files.set(path, changed); else files.delete(path);
    const r = await pluginHarness({ settings: h.settings, initialFiles: files });
    const links = await open(r);
    await links.resume.onclick();
    assert.match(r.plugin.status, /缺失、已变化或损坏/);
    assert.equal(links.data, null);
    await links.forget.onclick();
    assert.equal(r.files.get(path), changed);
    assert.equal(r.networkAttempts, 0);
  }
});

test('storage failure before confirmation prevents requests and a paused large batch resumes at the interrupted link', async () => {
  const h = await setup(null), links = await open(h);
  const urls = linksFor(500);
  await links.analyze(urls.join('\n'));
  const write = h.vault.adapter.write;
  h.vault.adapter.write = async () => { throw new Error('disk full'); };
  await links.confirm.onclick();
  assert.deepEqual(h.requests, []);
  assert.equal(h.settings.importQueue, undefined);
  assert.equal(links.selected.size, 500);
  h.vault.adapter.write = write;
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    if (h.requests.length === 3) throw fail('RATE_LIMITED');
    return { body: body() };
  } });
  await links.confirm.onclick();
  assert.deepEqual(h.requests, urls.slice(0, 3));
  assert.equal(h.settings.importQueue.offset, 2);
  assert.ok(h.settings.pausedUntil > Date.now());
  assert.equal(h.networkAttempts, 0);
  h.plugin.onunload();
});

test('a concurrent cursor update during a batch survives unrelated settings writes and the old confirmation', async () => {
  const h = await setup(null);
  const links = await open(h);
  await links.analyze(linksFor(600).join('\n'));
  await links.confirm.onclick();
  assert.equal(h.settings.importQueue.offset, 10);
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    if (h.requests.length === 11) h.settings.importQueue.offset = 30;
    return { body: body() };
  } });
  await links.confirm.onclick();
  assert.equal(h.settings.importQueue.offset, 30);
  assert.match(h.plugin.status, /列表已在其他位置更新/);
  const old = h.requests.length;
  await links.confirm.onclick();
  assert.equal(h.requests.length, old);
  assert.equal(h.settings.importQueue.offset, 30);
  assert.equal(h.networkAttempts, 0);
});

test('queue file edits between confirmations block further requests even when the list is cached', async () => {
  const h = await setup(null), links = await open(h);
  await links.analyze(linksFor(500).join('\n'));
  await links.confirm.onclick();
  const [path] = queueFiles(h);
  h.files.set(path, '外部改动');
  await links.confirm.onclick();
  assert.equal(h.requests.length, 10);
  assert.equal(h.settings.importQueue.offset, 10);
  assert.equal(h.files.get(path), '外部改动');
  assert.match(h.plugin.status, /缺失、已变化或损坏/);
  assert.equal(h.networkAttempts, 0);
});

test('settings failure leaves neither a referenced partial queue nor an unconfirmed download', async () => {
  const h = await setup(null), links = await open(h);
  await links.analyze(linksFor(600).join('\n'));
  h.plugin.saveData = async () => { throw new Error('disk full'); };
  await links.confirm.onclick();
  assert.equal(h.settings.importQueue, undefined);
  assert.equal(h.plugin.settings.importQueue, undefined);
  assert.equal(queueFiles(h).length, 0);
  assert.equal(h.requests.length + h.networkAttempts, 0);
});

test('unidentified short links survive subsequent batches and restart and still require a manual confirmation', async () => {
  const h = await setup(null), links = await open(h);
  const short = 'https://mp.weixin.qq.com/s/unknown';
  const known = linksFor(6);
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: url === short ? '<p>加载失败</p>' : body() };
  } });
  await links.analyze([short + '?key=FAKE_SECRET', ...known].join('\n'));
  links.sizes[5].onclick();
  await links.confirm.onclick();
  assert.equal(links.selected.size, 2);
  assert.deepEqual(h.settings.importQueue.urls, [...known.slice(4), short]);
  await links.confirm.onclick();
  assert.deepEqual(h.settings.importQueue.urls, [short]);
  assert.deepEqual(h.requests, [short, ...known]);
  const r = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  const calls = [];
  r.plugin.createHttp = () => ({ get: async url => {
    calls.push(url);
    return { body: '<script>var biz="TESTBIZ==";var mid="111";var idx="1";</script>' + body() };
  } });
  const resumed = await open(r);
  await resumed.resume.onclick();
  assert.equal(resumed.selected.size, 1);
  assert.equal(calls.length, 0);
  await resumed.confirm.onclick();
  assert.deepEqual(calls, [short]);
  assert.equal(r.settings.importQueue, undefined);
  assert.doesNotMatch(JSON.stringify([r.settings, ...r.files]), /FAKE_SECRET/);
  assert.equal(h.networkAttempts + r.networkAttempts, 0);
});

test('a single record changed during a body request is never replaced by the cached confirmation snapshot', async () => {
  const h = await setup(null), links = await open(h);
  await links.analyze(article(1).url);
  await links.confirm.onclick();
  const ledger = base + '/单篇归档记录.json';
  const newer = JSON.stringify({ ...JSON.parse(h.files.get(ledger)), revision: 'new-client' });
  await links.analyze(linksFor(3).join('\n'));
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    h.files.set(ledger, newer);
    return { body: body() };
  } });
  const start = h.writes.length;
  await links.confirm.onclick();
  assert.equal(h.requests.length, 2);
  assert.equal(h.files.get(ledger), newer);
  assert.deepEqual(h.writes.slice(start), []);
  assert.deepEqual(h.settings.importQueue.urls, [article(2).url, article(3).url]);
  assert.match(h.plugin.status, /重新载入/);
  assert.equal(h.networkAttempts, 0);
});
