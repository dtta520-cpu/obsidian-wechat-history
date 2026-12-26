import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, jobFor, base, root, manifest, index, noteText, notePath, body } from '../test-support/archive-fixtures.mjs';
import { imageKey } from '../src/retry-images.mjs';
import { emptyBody, imageHeaderMatches } from '../src/integrity.mjs';

const folder = base + '/专题', deep = folder + '/阅读';
const nested = deep + '/译文与笔记.md';
const url = 'https://mmbiz.qpic.cn/verify';
const name = imageKey(url) + '.png';
const image = base + '/附件/' + name;
const ref = '![640](../../附件/' + name + ')';
const files = [[folder, null], [deep, null]];

test('recursive lookup finds an edited note by article ID, opens it safely and never treats another account as the source', async () => {
  const job = jobFor(3), [a, b, c] = job.articles;
  const h = await setup(job, [...files, [nested, noteText(a)], [root + '/其他号', null], [root + '/其他号/副本.md', noteText(b)],
    [base + '/.ignore', null], [base + '/.ignore/笔记.md', noteText(c)]]);
  assert.deepEqual([...h.plugin.savedIds], [a.id]);
  const opened = [];
  h.app.workspace.openLinkText = async path => opened.push(path);
  await h.view.rowControls[0].open.onclick();
  assert.deepEqual(opened, [nested]);
  assert.equal(h.plugin.selected.size, 0);
  h.plugin.selected.add(a.id);
  await h.plugin.saveSelected();
  assert.equal(h.requests.length, 0);
  assert.equal(h.files.has(notePath(a)), false);
  assert.equal(JSON.parse(h.files.get(manifest)).results[0].file, '专题/阅读/译文与笔记.md');
  assert.ok(h.files.get(index).includes(encodeURIComponent('专题') + '/' + encodeURIComponent('阅读')));
  h.files.set(nested, noteText(b));
  await h.view.rowControls[0].open.onclick();
  assert.equal(opened.length, 1);
  await h.plugin.openLocalNote(a, '../其他号/副本.md');
  assert.equal(opened.length, 1);
  assert.equal(h.networkAttempts, 0);
});

test('offline repair flags empty text and nonempty invalid images; duplicate paths open separately and remain untouched', async () => {
  const job = jobFor(4), [a,b,c] = job.articles;
  const h = await setup(job, [...files,
    [nested, noteText(a, '\n# 只有标题\n\n---\n[查看微信原文](' + a.url + ')\n')],
    [notePath(b), noteText(b, '说明\n![640](附件/' + name + ')')],
    [notePath(c), noteText(c)], [folder + '/副本.md', noteText(c)],
    [base + '/附件', null], [image, Buffer.from('invalid png').buffer]]);
  let reads = 0;
  h.vault.readBinary = async file => { assert.equal(file.path, image); reads++; return new Uint8Array([1, 2, 3]).buffer; };
  const original = new Map(h.files);
  await h.view.inspect.onclick();
  assert.equal(h.plugin.catalog.audit.moved, 1);
  assert.equal(h.plugin.catalog.audit.suspiciousImages, 1);
  assert.equal(h.plugin.catalog.audit.emptyNotes, 1);
  assert.equal(h.plugin.catalog.audit.duplicates, 1);
  assert.equal(reads, 1);
  for (const [filter, size] of [['empty',1], ['suspicious',1], ['problem',3], ['duplicate',1]]) {
    h.view.chooseStatus(filter); assert.equal(h.view.rowControls.length, size, filter);
  }
  const opened = [];
  h.app.workspace.openLinkText = async path => opened.push(path);
  h.view.rowControls[0].open.onclick();
  for (const button of h.view.copies.querySelectorAll('.wechat-plan-list button')) await button.onclick();
  assert.deepEqual(opened, [notePath(c), folder + '/副本.md']);
  h.view.rebuild.onclick();
  assert.deepEqual(h.files, original);
  await h.view.preview.confirm.onclick();
  for (const [path, data] of original) if (path !== manifest) assert.equal(h.files.get(path), data);
  assert.match(h.files.get(index), /图片异常/);
  assert.match(h.files.get(index), /疑似空正文/);
  assert.equal(h.requests.length + h.images.length + h.networkAttempts, 0);
});

test('repair of a moved article honours relative paths and skips unrelated parent directories', async () => {
  const job = jobFor(1), [a] = job.articles;
  const before = noteText(a, ref + '\n![640](../../../附件/' + imageKey(url + '/other') + '.png)\n我自己的批注');
  const h = await setup(job, [...files, [nested, before]]);
  await h.plugin.checkIntegrity();
  assert.equal(h.plugin.catalog.audit.missingImages, 1);
  h.plugin.createHttp = () => ({ get: async u => { h.requests.push(u); return { body: body('<img data-src="' + url + '">') }; } });
  await h.plugin.retryImages();
  assert.deepEqual(h.requests, [a.url]);
  assert.deepEqual(h.images, [url]);
  assert.ok(h.files.has(image));
  assert.equal(h.files.get(nested), before);
  assert.equal(h.networkAttempts, 0);
});

test('interrupted image marker recovers from an old ledger while ordinary remote-only notes stay opt-out', async () => {
  const job = jobFor(2), [a, b] = job.articles;
  job.selection.ids = [a.id];
  const h = await setup(job, [[notePath(b), noteText(b, '![640](' + url + ')')]]);
  let crash;
  h.plugin.createHttp = () => ({ get: async () => ({ body: body('<img data-src="' + url + '">') }) });
  h.plugin.createImages = () => ({ get: async () => { crash = new Map(h.files); return { extension: 'png', data: Buffer.from('ok') }; } });
  await h.plugin.saveSelected();
  const r = await setup(job, [...crash]);
  assert.equal(r.view.stats.imageNotes, 1);
  await r.plugin.checkIntegrity();
  assert.equal(r.view.stats.imageNotes, 1);
  await r.plugin.retryImages();
  assert.deepEqual(r.images, [url]);
  assert.equal(r.files.get(notePath(b)), h.files.get(notePath(b)));
  assert.ok(!r.files.get(notePath(a)).includes('pending-images'));
});

test('image header check covers supported formats and allows valid short bodies', () => {
  for (const [ext, header] of [['png',[137,80,78,71,13,10,26,10]], ['jpg',[255,216,255]],
    ['gif',Buffer.from('GIF89a')], ['avif',Buffer.from('1234ftypavif')], ['webp',Buffer.from('RIFF1234WEBP')]]) {
    assert.equal(imageHeaderMatches('x.' + ext, header), true);
    assert.equal(imageHeaderMatches('x.' + ext, Buffer.from('Not an image')), false);
  }
  assert.equal(emptyBody('---\narticle_id: "a"\n---\n# 标题\n\n\u200b'), true);
  assert.equal(emptyBody('---\narticle_id: "a"\n---\n# 标题\n\n好'), false);
  assert.equal(emptyBody(ref), false);
  assert.equal(emptyBody('# 失去图片的文章\n\n---\n[查看微信原文](https://mp.weixin.qq.com/s/demo)\n'
    + '\n<!-- wechat-history-archive:pending-images ' + 'a'.repeat(64) + ' -->\n'), true);
});
test('cold local startup and inspection use bounded read groups; warm metadata skips Markdown reads', async () => {
  const job = jobFor(512);
  const notes = job.articles.map(a => [notePath(a), noteText(a)]);
  const h = await setup(job, notes);
  let active = 0, peak = 0, reads = 0;
  const read = h.vault.read;
  h.vault.read = async file => {
    if (!file.path.endsWith('.md')) return read(file);
    reads++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return read(file);
  };
  for (const operation of ['restoreCatalog', 'checkIntegrity']) {
    if (operation === 'restoreCatalog') h.plugin.clearCatalog();
    reads = 0; peak = 0;
    await h.plugin[operation]();
    assert.ok(peak > 1 && peak <= 8);
    assert.equal(h.plugin.savedIds.size, 512);
    assert.equal(reads, 512);
  }
  const lookup = new Map(job.articles.map(a => [notePath(a), { frontmatter: { article_id: a.id } }]));
  h.app.metadataCache = { getFileCache: file => lookup.get(file.path) };
  h.plugin.clearCatalog();
  reads = 0;
  await h.plugin.restoreCatalog();
  assert.equal(reads, 0);
  assert.equal(h.plugin.savedIds.size, 512);
  assert.equal(h.requests.length + h.networkAttempts, 0);
});
