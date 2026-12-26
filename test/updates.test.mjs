import { archiveIndex } from '../src/archive-index.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { enumerateHistory } from '../src/core.mjs';
import { filterArticles, transferLabel, catalogStats } from '../src/catalog-tools.mjs';
import { noteName } from '../src/article-format.mjs';

const root = '公众号归档', base = root + '/甲号', manifest = base + '/归档记录.json';
const index = base + '/公众号归档索引.md';
const article = (mid, biz = 'TESTBIZ==') => ({
  id: biz + ':' + mid + ':1', title: '周报 ' + mid, publishedAt: '2026-11-01T16:00:00Z',
  url: 'https://mp.weixin.qq.com/s?__biz=' + encodeURIComponent(biz) + '&mid=' + mid + '&idx=1',
});
const items = [article(3), article(2), article(1)];
const page = (offset, ids, end = false) => ({
  offset, nextOffset: end ? null : offset + 10, canContinue: !end, messageCount: ids.length,
  articles: ids.map(id => article(id)), unresolved: 0,
});
const record = (articles = items, nickname = '甲号') => ({
  account: { biz: articles[0].id.split(':')[0], nickname }, scope: { type: 'history' },
  articles, results: [], pages: [{ offset: 0, nextOffset: null }], source: articles[0].url,
  selection: { ids: [articles[1]?.id].filter(Boolean) }, endpointExhausted: true, directoryStatus: 'COMPLETE',
});
const fault = code => Object.assign(new Error(code), { code });
async function setup(job = record(), extra = []) {
  const initialFiles = new Map([[root, null], [base, null], [manifest, JSON.stringify(job)], [index, archiveIndex(job)], ...extra]);
  const h = await pluginHarness({ settings: { articleUrl: job.source, outputFolder: root, lastCatalog: manifest,
    lastIndex: index, downloadImages: true }, initialFiles });
  h.requests = [];
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: '<div id="js_content">周报正文</div>' };
  } });
  await h.plugin.open();
  h.view = h.leaves[0].view;
  return h;
}

test('增量遇到整页已知文章才停止，保留目录、勾选和分页断点，不请求正文', async () => {
  const job = record();
  const h = await setup(job);
  const offsets = [];
  h.plugin.readHistory = async (_account, _http, onPage) => enumerateHistory({
    firstPage: page(0, [5, 4, 3]), onPage,
    fetchPage: async offset => {
      offsets.push(offset);
      assert.equal(offset, 10);
      return page(10, [2, 1]);
    },
  });
  assert.equal(h.view.checkButton.hidden, false);
  const existingControl = h.view.rowControls[1].checkbox;
  await h.view.checkButton.onclick();
  assert.equal(h.view.rowControls[3].checkbox, existingControl);
  assert.deepEqual(offsets, [10]);
  assert.deepEqual(h.requests, []);
  const latest = JSON.parse(h.files.get(manifest));
  assert.deepEqual(latest.articles.map(a => a.id), [5, 4, 3, 2, 1].map(mid => article(mid).id));
  assert.deepEqual(latest.pages, job.pages);
  assert.equal(latest.lastIncrement.endReason, 'known_page');
  assert.deepEqual(latest.lastIncrement.ids, [article(5).id, article(4).id]);
  assert.deepEqual(latest.selection.ids, job.selection.ids);
  assert.match(h.files.get(index), /增量检查发现 2 篇/);
  h.view.newOnly.onclick();
  assert.equal(h.view.rowControls.length, 2);
  assert.equal(h.view.saveButton.textContent.includes('（1）'), true);
  await h.view.selectUnsaved.onclick();
  assert.equal(h.plugin.selected.size, 3);
  const reopened = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  assert.equal(reopened.plugin.catalog.job.articles.length, 5);
  assert.equal(reopened.plugin.selected.size, 3);
  const beforeEmpty = h.files.get(manifest);
  await h.plugin.checkUpdates();
  assert.deepEqual(Array.from((await h.plugin.readJob(manifest)).lastIncrement.ids), []);
  assert.equal(h.files.get(manifest), beforeEmpty, 'No-op check leaves the full ledger unchanged');
  assert.equal(h.view.newOnly.hidden, false, 'Earlier additions remain available until saved');
  assert.equal(h.view.rowControls.length, 5);
  h.view.newOnly.onclick();
  assert.equal(h.view.rowControls.length, 2);
  h.view.chooseStatus('recent');
  assert.equal(h.view.rowControls.length, 0, 'The last check itself found no new entries');
});

test('检查新增只接受可核实的结果，中断、限流、空响应和未解析记录不覆盖旧数据', async () => {
  for (const code of ['CANCELLED', 'RATE_LIMITED', 'PAGINATION_UNCERTAIN', 'UNRESOLVED']) {
    const h = await setup();
    const prior = h.files.get(manifest);
    h.plugin.readHistory = async (_a, _h, onPage) => enumerateHistory({
      firstPage: page(0, [6]), onPage,
      fetchPage: async () => {
        if (code === 'CANCELLED') { h.plugin.stopTask(); return page(10, [3], true); }
        if (code === 'PAGINATION_UNCERTAIN') return page(10, []);
        if (code === 'UNRESOLVED') return { ...page(10, [3], true), unresolved: 1 };
        throw fault(code);
      },
    });
    await h.plugin.checkUpdates();
    assert.equal(h.files.get(manifest), prior);
    assert.equal(h.files.get(index), archiveIndex(JSON.parse(prior)));
    assert.equal(h.plugin.catalog.job.articles.length, 3);
    assert.equal(h.plugin.selected.size, 1);
    assert.equal(h.plugin.running, false);
  }
});

test('增量连接重试仍用增量模式，已知第一页后不再翻页', async () => {
  const h = await setup();
  let attempts = 0;
  h.plugin.readHistory = async (_a, _h, onPage) => {
    if (++attempts === 1) throw fault('AUTH_REQUIRED');
    return enumerateHistory({ firstPage: page(0, [3, 2]), onPage, fetchPage: () => assert.fail('翻页过多') });
  };
  await h.plugin.checkUpdates();
  assert.equal(h.plugin.historyConnection.incremental, true);
  await h.plugin.retryHistoryConnection(true);
  assert.equal(attempts, 2);
  assert.equal(h.plugin.catalog.job.lastIncrement.pages, 1);
  assert.equal(h.plugin.catalog.job.articles.length, 3);
  assert.deepEqual(h.requests, []);
});

test('小目录在首个混合页到达末页时也可合并新增，保留原条目和顺序', async () => {
  const h = await setup();
  h.plugin.readHistory = async (_account, _http, onPage) => enumerateHistory({
    firstPage: page(0, [5, 4, 3, 2], true), onPage,
    fetchPage: () => assert.fail('已到达末页'),
  });
  await h.plugin.checkUpdates();
  const latest = JSON.parse(h.files.get(manifest));
  assert.equal(latest.lastIncrement.pages, 1);
  assert.equal(latest.lastIncrement.endReason, 'explicit_nonadvancing_end');
  assert.deepEqual(latest.articles, [article(5), article(4), ...items]);
  assert.deepEqual(h.requests, []);
});

test('未完成的历史目录不能检查新增', async () => {
  const h = await setup({ ...record(), endpointExhausted: false });
  assert.equal(h.view.checkButton.hidden, true);
  await h.plugin.checkUpdates();
  assert.equal(h.writes.length, 0);
});

test('本地切换历史、合集、单篇任务，更新链接与索引，不混入其它任务的勾选和筛选', async () => {
  const other = [article(15, 'SECOND=='), article(14, 'SECOND==')];
  const b = root + '/乙号', alt = b + '/归档记录.json';
  const album = b + '/合集-12345-归档记录.json', single = b + '/单篇归档记录.json';
  const albumUrl = 'https://mp.weixin.qq.com/mp/appmsgalbum?action=getalbum&__biz=SECOND%3D%3D&album_id=12345';
  const history = record(other, '乙号');
  const h = await setup(record(), [[b, null], [alt, JSON.stringify(history)],
    [album, JSON.stringify({ ...history, source: albumUrl, scope: { type: 'album', id: '12345', title: '专辑', url: albumUrl } })],
    [single, JSON.stringify({ ...history, scope: { type: 'single' }, source: undefined, endpointExhausted: false })],
    [b + '/错误记录.json', 'ignored']]);
  assert.equal(h.plugin.localTasks().length, 4);
  h.view.search.value = '不匹配'; h.view.search.oninput();
  await h.plugin.switchTask(alt);
  assert.equal(h.view.urlInput.inputEl.value, other[0].url);
  assert.equal(h.view.rowControls.length, 2);
  assert.deepEqual([...h.plugin.selected], [other[1].id]);
  await h.view.clearSelection.onclick();
  await h.plugin.switchTask(album);
  assert.equal(h.view.singleButton.disabled, true);
  assert.equal(h.view.checkButton.hidden, true);
  assert.match(h.plugin.lastIndex, /合集-专辑/);
  await h.plugin.switchTask(single);
  assert.equal(h.view.checkButton.hidden, true);
  assert.match(h.plugin.lastIndex, /单篇归档索引/);
  const reopened = await pluginHarness({settings:h.settings, initialFiles:h.files});
  assert.equal(reopened.plugin.catalog.job.scope.type, 'single');
  await h.plugin.switchTask(manifest);
  assert.deepEqual([...h.plugin.selected], [items[1].id]);
  await h.plugin.switchTask(alt);
  assert.equal(h.plugin.selected.size, 0);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.writes, [alt]);
});

test('无效任务不会换掉当前目录，也不会向笔记库其它位置写入', async () => {
  const badPath = root + '/乙号/归档记录.json';
  const h = await setup(record(), [[root + '/乙号', null], [badPath, JSON.stringify({ ...record(), source:'https://example.com/' })]]);
  for (const path of [badPath, '../其他库/归档记录.json', base + '/未知.json']) {
    await h.plugin.switchTask(path);
    assert.equal(h.plugin.catalog.manifest, manifest);
    assert.equal(h.plugin.selected.size, 1);
  }
  assert.deepEqual(h.requests, []);
  assert.equal(h.writes.length, 0);
});

test('标题和北京时间日期筛选可组合，日期包含边界，未知日期和反向范围处理正确', async () => {
  const list = ['2026-10-31T15:59:59Z', '2026-10-31T16:00:00Z', '2026-11-01T15:59:59Z', '2026-11-01T16:00:00Z', null]
    .map((publishedAt, i) => ({ ...article(i + 1), publishedAt }));
  assert.deepEqual(filterArticles(list, { from:'2026-11-01', to:'2026-11-01' }), list.slice(1,3));
  const h = await setup(record(list));
  h.view.from.value = '2026-11-01'; h.view.to.value = '2026-11-01'; h.view.from.oninput();
  assert.equal(h.view.rowControls.length, 2);
  h.view.search.value = '周报 3'; h.view.search.oninput();
  await h.view.selectAll.onclick();
  assert.deepEqual([...h.plugin.selected], [list[1].id,list[2].id]);
  h.view.from.value = '2026-11-02'; h.view.from.oninput();
  assert.match(h.view.filterHint.textContent,/不能晚于/);
  assert.equal(h.view.rowControls.length, 0);
  h.view.reset.onclick();
  assert.equal(h.view.rowControls.length, 5);
  assert.equal(h.plugin.selected.size, 2);
});

test('明确选择整个任务重试只请求失败文章，不扩大到已勾选、访问受限或冲突条目', async () => {
  const job = record([article(9), ...items]);
  job.results = [{id: job.articles[0].id, status: 'failed', code:'BODY_UNAVAILABLE'},
    {id: items[1].id, status: 'unavailable', code:'ARTICLE_PRIVATE'},
    {id: items[2].id, status: 'failed', code:'FILE_CONFLICT'}];
  const h = await setup(job);
  assert.equal(h.view.metrics.failed.textContent,'2');
  assert.equal(h.view.metrics.unavailable.textContent,'1');
  assert.equal(h.view.retryFailed.disabled, false);
  await h.view.retryFailed.onclick();
  assert.deepEqual(h.requests, []);
  h.view.preview.scopes.all.onclick();
  await h.view.preview.confirm.onclick();
  assert.deepEqual(h.requests,[article(9).url]);
  assert.deepEqual([...h.plugin.selected], [items[0].id]);
  assert.equal(h.view.metrics.saved.textContent,'1');
  assert.equal(h.view.retryFailed.disabled,true);
  assert.equal(h.plugin.transfer.downloaded,1);
  assert.match(h.view.transferEl.textContent,/已处理 1\/1/);
  const restored = await pluginHarness({settings:h.settings, initialFiles:h.files});
  assert.deepEqual([...restored.plugin.selected],[items[0].id]);
});

test('网络中断的文章重启后可单独重试，未尝试的文章保持勾选', async () => {
  const h = await setup();
  await h.view.selectAll.onclick();
  h.plugin.createHttp = () => ({get: async () => { throw fault('NETWORK_ERROR'); }});
  await h.plugin.saveSelected();
  assert.equal(h.view.metrics.failed.textContent, '1');
  assert.match(h.files.get(index), /其他待补齐 \*\*1 条\*\*/);
  const restored = await pluginHarness({settings:h.settings, initialFiles:h.files});
  const calls = [];
  restored.plugin.createHttp = () => ({get:async url => { calls.push(url); return {body:'<div id="js_content">文章</div>'}; }});
  await restored.plugin.saveSelected({retryFailed:true});
  assert.deepEqual(calls,[items[0].url]);
  assert.deepEqual([...restored.plugin.selected],items.slice(1).map(a=>a.id));
  assert.equal(restored.plugin.catalog.job.interruptedId,undefined);
  assert.ok(restored.files.has(base + '/' + noteName(items[0])));
});

test('速度、预计剩余时间和归档统计区分处理数、下载数和失败数', () => {
  const stats = catalogStats(items, new Map([[items[0].id,{status:'saved',imagesSaved:3}], [items[1].id,{status:'failed'}]]));
  assert.deepEqual(stats,{saved:1,pending:1,failed:1,unavailable:0,retryable:1,imageNotes:0,images:3});
  const transfer = {started:1000,processed:4,downloaded:3,total:10,unit:'篇'};
  assert.match(transferLabel(transfer,11000),/平均 18.0 篇\/分钟 · 预计剩余 15 秒/);
  assert.doesNotMatch(transferLabel({...transfer,finished:11000},20000),/预计剩余/);
  assert.doesNotMatch(transferLabel({...transfer,processed:0,downloaded:0},1000),/NaN|Infinity/);
});

const cdn = 'https://mmbiz.qpic.cn/';
const firstUrl = cdn + 'diary(1)/0?wx_fmt=png';
const secondUrl = cdn + 'post/1';
const picture = { extension: 'png', data: new Uint8Array([1, 2, 3]) };
const note = base + '/' + noteName(items[1]);
const resultOf = h => JSON.parse(h.files.get(manifest)).results.find(item => item.id === items[1].id);
async function prepareFailedImages() {
  const h = await setup();
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: '<div id="js_content"><p>原始正文</p><img data-src="' + cdn + 'local">'
      + '<p><img alt="图一" data-src="' + firstUrl + '"></p>'
      + '<table><tr><td>示例</td><td><img alt="图二" data-src="' + secondUrl + '"></td></tr></table></div>' };
  } });
  h.plugin.createImages = () => ({ get: async url => {
    if (url !== cdn + 'local') throw fault('IMAGE_HTTP_ERROR');
    return picture;
  } });
  await h.plugin.saveSelected();
  assert.equal(resultOf(h).failedImageIds.length, 2);
  assert.equal(resultOf(h).imagesSaved, 1);
  assert.ok(!h.files.get(manifest).includes(cdn));
  assert.equal(h.view.retryImages.disabled, false);
  assert.match(h.files.get(index), /待补图笔记 \*\*1 篇/);
  return h;
}

test('补图保留用户批注、其他链接和已存附件，跨重启仅重试仍失败的图片', async () => {
  const h = await prepareFailedImages();
  const writtenUrl = firstUrl.replace('(', '%28').replace(')', '%29');
  const inline = '![640](' + writtenUrl + ')';
  const tick = String.fromCharCode(96);
  const extra = '\r\n手写批注\r\n![640](' + cdn + 'custom)\n[手动链接](' + secondUrl + ')\n'
    + tick + inline + tick + '\n~~~md\n' + inline + '\n~~~\n';
  const before = h.files.get(note).replace('原始正文', '已编辑正文');
  h.files.set(note, before + extra);
  const urls = [];
  h.plugin.createImages = () => ({ get: async url => {
    urls.push(url);
    if (url === secondUrl) throw fault('IMAGE_HTTP_ERROR');
    return picture;
  } });
  await h.view.retryImages.onclick();
  await h.view.preview.confirm.onclick();
  assert.deepEqual(urls, [writtenUrl, secondUrl]);
  assert.equal(resultOf(h).failedImageIds.length, 1);
  assert.equal(resultOf(h).imagesSaved, 2);
  assert.equal(h.requests.length, 1);
  const reopened = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  reopened.plugin.createImages = () => ({ get: async url => { urls.push(url); return picture; } });
  await reopened.plugin.retryImages();
  assert.deepEqual(urls, [writtenUrl, secondUrl, secondUrl]);
  const after = reopened.files.get(note);
  const paths = [...after.matchAll(/附件\/[a-f0-9]+\.png/g)].map(match => match[0]);
  assert.equal(paths.length, 3);
  for (const path of paths) assert.ok(reopened.files.has(base + '/' + path));
  assert.equal(after, before.replace(writtenUrl, paths[1]).replace(secondUrl, paths[2]) + extra);
  assert.deepEqual(resultOf(reopened).failedImageIds, []);
  assert.equal(resultOf(reopened).imagesSaved, 3);
  assert.ok(!resultOf(reopened).warnings.includes('IMAGE_FAILED'));
  assert.match(reopened.files.get(index), /待补图笔记 \*\*0 篇/);
  await reopened.plugin.retryImages();
  assert.equal(urls.length, 3);
});

test('补图期间遇到用户编辑、文件来源冲突、关闭图片下载或停止，保留原笔记和待补图记录', async () => {
  for (const mode of ['edit', 'conflict', 'disabled', 'stop']) {
    const h = await prepareFailedImages();
    let expected = h.files.get(note), count = 0;
    if (mode === 'disabled') h.plugin.settings.downloadImages = false;
    if (mode === 'conflict') {
      expected = expected.replace(items[1].id, items[0].id);
      h.files.set(note, expected);
    }
    h.plugin.createImages = () => ({ get: async () => {
      if (mode === 'stop') h.plugin.stopTask();
      if (mode === 'edit' && !count) { expected += '\n补图过程中编辑'; h.files.set(note, expected); }
      count++;
      return picture;
    } });
    await h.plugin.retryImages();
    assert.equal(h.files.get(note), expected, mode);
    assert.equal(count, mode === 'edit' ? 2 : mode === 'stop' ? 1 : 0, mode);
    assert.equal(resultOf(h).failedImageIds.length, 2, mode);
    assert.equal(h.plugin.running, false);
  }
});

test('旧版补图只识别微信图片域名上的归档格式，主动保留远程图片的任务不发请求', async () => {
  for (const warning of ['IMAGE_HTTP_ERROR', 'IMAGE_REMOTE_ONLY']) {
    const job = record();
    job.results = [{ id: items[1].id, status: 'saved', file: noteName(items[1]), warnings: [warning] }];
    const text = '---\narticle_id: ' + items[1].id + '\ncustom: "![640](' + cdn + 'header)"\n---\n![640](' + secondUrl + ')\n'
      + '![640](https://example.org/1)\n![手写](' + cdn + 'custom)\n';
    const h = await setup(job, [[note, text]]);
    const urls = [];
    h.plugin.createImages = () => ({ get: async url => { urls.push(url); return picture; } });
    await h.plugin.retryImages();
    const retry = warning === 'IMAGE_HTTP_ERROR';
    assert.deepEqual(urls, retry ? [secondUrl] : []);
    assert.equal(h.files.get(note).includes(secondUrl), !retry);
    assert.ok(h.files.get(note).endsWith(text.slice(text.indexOf('![640](https://example.org'))));
  }
});
