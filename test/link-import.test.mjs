import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLinks, importLink, IMPORT_BYTES } from '../src/link-import.mjs';
import { setup, article, jobFor, body, noteText, notePath, fail, base, manifest, index } from '../test-support/archive-fixtures.mjs';
import { pluginHarness } from '../test-support/plugin-harness.mjs';

const short = 'https://mp.weixin.qq.com/s/public-short';
const original = article(7).url;
const privateInput = original + '&pass_ticket=FAKE_TICKET&key=FAKE_SECRET&uin=FAKE_UIN#FAKE_HASH';
const singleLedger = base + '/单篇归档记录.json';

test('mixed Markdown, entities and lines deduplicate public URLs without retaining surrounding text or session parameters', async () => {
  const result = await parseLinks('秘密消息 [文章](' + privateInput + ')。' + original.replaceAll('&', '&amp;')
    + '\n<' + short + '?pass_ticket=FAKE_TICKET>；' + short.replace('https:', 'http:') + '\n'
    + 'https://evil.example/s/foo https://mp.weixin.qq.com.evil.example/s/bar https://mp.weixin.qq.com/mp/appmsgalbum?__biz=TESTBIZ==&album_id=12345');
  assert.equal(result.rows.length, 2);
  assert.equal(result.duplicates, 2);
  assert.equal(result.invalid, 1);
  assert.equal(result.rows[0].id, article(7).id);
  assert.equal(result.rows[1].short, true);
  assert.doesNotMatch(JSON.stringify(result), /FAKE|秘密/);
  for (const bad of ['https://example.com/s/abc', 'https://mp.weixin.qq.com/s?__biz=abc&mid=a',
    'https://user@mp.weixin.qq.com/s/abc', short + '/extra', short + '%2Fxx', 'https://mp.weixin.qq.com/s']) {
    assert.throws(() => importLink(bad));
  }
  await assert.rejects(parseLinks('x'.repeat(IMPORT_BYTES + 1)), { code: 'FILE_TOO_LARGE' });
});

test('TXT import is offline and skips a moved note, known short alias and duplicates without altering the history task', async () => {
  const job = jobFor(8);
  job.articles[1].url = short;
  job.selection.ids = [article(2).id];
  const folder = base + '/主题';
  const h = await setup(job, [[folder, null], [folder + '/移动笔记.md', noteText(article(7))], [index, '自己的索引']]);
  const ledger = h.files.get(manifest);
  const links = h.view.links;
  links.toggle.onclick();
  const content = [privateInput, short + '?key=FAKE', article(5).url, article(5).url, '非链接文本'].join('\n');
  Object.defineProperty(links.file, 'files', { value: [{ name: '待读.txt', size: 800, text: async () => content }] });
  await links.file.onchange();
  assert.equal(links.input.value, content);
  await links.parse.onclick();
  assert.equal(links.data.rows.length, 2);
  assert.equal(links.data.duplicates, 2);
  assert.equal(links.selected.size, 1);
  assert.equal(links.input.value, '');
  assert.deepEqual(h.requests, []);
  assert.equal(h.writes.length, 0);
  assert.match(links.summary.textContent, /已归档 1/);
  await links.confirm.onclick();
  assert.deepEqual(h.requests, [article(5).url]);
  assert.deepEqual([...h.plugin.selected], [article(2).id]);
  assert.equal(h.plugin.savedIds.has(article(5).id), true);
  assert.ok(h.files.has(singleLedger));
  assert.equal(h.files.get(manifest), ledger);
  assert.equal(h.files.get(index), '自己的索引');
  assert.equal(h.settings.lastCatalog, manifest);
  assert.equal(h.settings.lastIndex, index);
  assert.doesNotMatch(JSON.stringify([h.settings, ...h.files]), /FAKE|非链接文本/);
  assert.equal(h.networkAttempts, 0);
});

test('confirmed batches persist only remaining clean links; restart, focus and resume preview send nothing automatically', async () => {
  const job = jobFor(21), h = await setup(null);
  const links = h.view.links;
  links.toggle.onclick();
  const text = job.articles.map(a => a.url + '&pass_ticket=FAKE_TICKET#FAKE_PRIVATE').join('\n');
  await links.analyze(text);
  assert.equal(links.list.querySelectorAll('label').length, 20);
  links.next.onclick();
  assert.equal(links.list.querySelectorAll('label').length, 1);
  links.prev.onclick();
  const first = links.list.querySelector('input');
  first.checked = false; first.onchange();
  links.sizes[5].onclick();
  assert.equal(links.selected.size, 20);
  assert.equal(h.settings.importQueue, undefined);
  await links.confirm.onclick();
  assert.deepEqual(h.requests, job.articles.slice(1, 6).map(a => a.url));
  assert.equal(h.settings.importQueue.urls.length, 15);
  assert.doesNotMatch(JSON.stringify([h.settings, ...h.files]), /FAKE/);
  const r = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  const calls = [];
  r.plugin.createHttp = () => ({ get: async url => { calls.push(url); return { body: body() }; } });
  await r.plugin.open();
  await r.plugin.retryHistoryConnection(true);
  const panel = r.leaves[0].view.links;
  panel.toggle.onclick();
  await panel.resume.onclick();
  assert.equal(panel.selected.size, 15);
  assert.equal(calls.length, 0);
  await panel.confirm.onclick();
  assert.equal(calls.length, 10);
  assert.equal(r.settings.importQueue.urls.length, 5);
  await panel.confirm.onclick();
  assert.equal(r.settings.importQueue, undefined);
  assert.deepEqual([...h.requests, ...calls], job.articles.slice(1).map(a => a.url));
  assert.equal(JSON.parse(r.files.get(singleLedger)).articles.length, 20);
  assert.equal(r.networkAttempts + h.networkAttempts, 0);
});

test('two accounts and both URL forms share one budget, resolve aliases once, and never invoke history', async () => {
  const h = await setup(null, [], { platform: 'darwin' });
  const other = original.replace('TESTBIZ', 'NEXTBIZ');
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    const html = url === short ? '<script>var biz="TESTBIZ=="; var mid="7"; var idx="1";</script>' + body()
      : body().replace('示例号', '另一个号');
    return { body: html };
  } });
  const links = h.view.links;
  links.toggle.onclick();
  await links.analyze([short, original, other].join('\n'));
  assert.match(links.summary.textContent, /待联网识别短链接 1/);
  assert.equal(h.requests.length, 0);
  await links.confirm.onclick();
  assert.deepEqual(h.requests, [short, other]);
  assert.ok(h.files.has(singleLedger));
  assert.ok(h.files.has('公众号归档/另一个号/单篇归档记录.json'));
  assert.equal(h.files.has(manifest), false);
  assert.equal(h.networkAttempts, 0);
  await links.analyze([short, original, other].join('\n'));
  assert.equal(links.selected.size, 0);
});

test('imports stop on challenges, HTTP throttling, service failure and interrupted transfers with no trailing request', async () => {
  for (const code of ['RATE_LIMITED', 'VERIFICATION_REQUIRED', 'SERVICE_UNAVAILABLE', 'NETWORK_ERROR']) {
    const h = await setup(null), links = h.view.links;
    h.plugin.createHttp = () => ({ get: async url => {
      h.requests.push(url);
      if (h.requests.length === 2) throw fail(code);
      return { body: body() };
    } });
    links.toggle.onclick();
    await links.analyze(jobFor(40).articles.map(a => a.url).join('\n'));
    await links.confirm.onclick();
    assert.equal(h.requests.length, 2);
    assert.equal(h.settings.importQueue.urls.length, 39);
    assert.equal(JSON.parse(h.files.get(singleLedger)).articles.length, 1);
    if (code === 'RATE_LIMITED') {
      assert.equal(links.confirm.disabled, true);
      await links.confirm.onclick();
      assert.equal(h.requests.length, 2);
      await links.resume.onclick();
      assert.equal(links.confirm.disabled, true);
    }
    assert.equal(h.networkAttempts, 0);
    h.plugin.onunload();
  }
});
test('a resolved short link also removes its later long form from the next batch', async () => {
  const h = await setup(null);
  const links = h.view.links;
  links.toggle.onclick();
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: (url === short ? '<script>var biz="TESTBIZ==";var mid="7";var idx="1";</script>' : '') + body() };
  } });
  await links.analyze([short, ...jobFor(4).articles.map(a => a.url), original].join('\n'));
  links.sizes[5].onclick();
  await links.confirm.onclick();
  assert.equal(links.selected.size, 0);
  assert.equal(h.settings.importQueue, undefined);
  assert.equal(h.requests.length, 5);
  assert.ok(!h.requests.includes(original));
});

test('adjacent links separated by punctuation stay distinct and encoded query separators survive', async () => {
  const links = [short, article(1).url, article(2).url, article(3).url];
  const mixed = short + ',' + links[1].replaceAll('&', '&amp;') + ';' + links[2] + '|' + links[3];
  const parsed = await parseLinks(mixed);
  assert.deepEqual(parsed.rows.map(row => row.url), links);
  assert.equal(parsed.invalid + parsed.duplicates, 0);
  assert.equal((await parseLinks('https://example.invalid/?url=' + short)).rows.length, 0);
});
