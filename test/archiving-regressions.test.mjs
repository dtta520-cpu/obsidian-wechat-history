import { archiveIndex } from '../src/archive-index.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { noteName } from '../src/article-format.mjs';
import { enumerateHistory } from '../src/core.mjs';
import { singleArticle } from '../src/single-article.mjs';

const account = { biz: 'TESTBIZ==', nickname: '测试号', title: '周报' };
const root = '公众号归档', base = root + '/' + account.nickname;
const manifest = base + '/归档记录.json', index = base + '/公众号归档索引.md';
const article = (mid, title = '周报') => ({
  id: account.biz + ':' + mid + ':1', title, publishedAt: '2026-12-20T00:00:00Z',
  url: 'https://mp.weixin.qq.com/s?__biz=TESTBIZ%3D%3D&mid=' + mid + '&idx=1',
});
const first = article(100), second = article(101, '第二篇');
const pathFor = a => base + '/' + noteName(a);
const page = (mid, inner = '<p>这是测试号的一段模拟正文，只在内存笔记库里使用。</p>') =>
  '<h1 id="activity-name">周报</h1><a id="js_name">测试号</a>' +
  '<script>var biz="TESTBIZ==";var mid="' + mid + '";var idx="1";</script>' +
  '<div id="js_content">' + inner + '</div>';
function respond(plugin, body) {
  plugin.createHttp = () => ({ get: async () => ({ body }) });
}
async function setup({ articles = [first, second], ids = [], extra = [], partial = false } = {}) {
  const job = { account, source: first.url, scope: {type:'history'}, articles, results: [],
    pages: [{offset:0, nextOffset:partial ? 10 : null}], endpointExhausted: !partial,
    selection: { ids }, status: partial ? 'PAUSED' : 'AWAITING_SELECTION' };
  const settings = { articleUrl: first.url, outputFolder: root, downloadImages: false, lastCatalog: manifest };
  const initialFiles = new Map([[root,null],[base,null],[manifest,JSON.stringify(job)],[index,'已有索引'],...extra]);
  const h = await pluginHarness({ settings, initialFiles });
  respond(h.plugin, page(100));
  h.plugin.readHistory = async (_account, _http, onPage) => enumerateHistory({ onPage,
    firstPage: { offset:0, nextOffset:null, canContinue:false, messageCount:articles.length, unresolved:0, articles } });
  return h;
}

test('01 同一公众号换入口后第一页就限流，应保留上次目录、断点和勾选', async () => {
  const h = await setup({partial:true, ids:[second.id],extra:[[pathFor(first),'保留本地笔记']]});
  const old = h.files.get(manifest);
  await h.plugin.open();
  await h.leaves[0].view.urlInput.change(second.url);
  respond(h.plugin, page(101).replace('周报',second.title));
  h.plugin.readHistory = async () => { throw Object.assign(new Error('限流'), {code:'RATE_LIMITED'}); };
  await h.plugin.fetchCatalog();
  assert.equal(h.files.get(pathFor(first)), '保留本地笔记');
  assert.equal(h.files.get(index),'已有索引');
  const after = JSON.parse(h.files.get(manifest));
  const before = JSON.parse(old);
  assert.deepEqual([after.articles.length,after.pages.length,after.selection?.ids],
    [before.articles.length,before.pages.length,before.selection.ids]);
  assert.deepEqual(after.articles,before.articles);
  assert.deepEqual(after.pages,before.pages);
});

test('02 请求 100 却收到 999 的页面，批量保存应和单篇一样拒绝错配', async () => {
  const h = await setup({ids:[first.id]});
  const different = page(999,'<p>这是第999篇的正文。</p>');
  assert.throws(() => singleArticle(different,first.url), {code:'ARTICLE_MISMATCH'});
  respond(h.plugin, different);
  await h.plugin.saveSelected();
  assert.ok(!h.files.get(pathFor(first))?.includes('这是第999篇的正文'), '错误正文已写入第100篇，' + h.plugin.status);
  assert.equal(h.plugin.completed,0);
});

test('03 移除无地址的占位图片后正文为空，不应标为已保存', async () => {
  const h = await setup({ids:[first.id]});
  respond(h.plugin, page(100,'<img alt="占位图">'));
  await h.plugin.saveSelected();
  assert.equal(h.plugin.completed,0, JSON.stringify(h.plugin.catalog.job.results[0]));
  assert.ok(!h.files.has(pathFor(first)));
});

test('04 目录里只有同名的其他文章，不能据此认定已找到入口文章', async () => {
  const h = await setup({ articles:[article(999)] });
  await h.plugin.fetchCatalog();
  assert.equal(h.plugin.catalog.job.endpointExhausted, false, JSON.stringify({seedArticleFound:h.plugin.catalog.job.seedArticleFound, status:h.plugin.status}));
});

test('05 刷新完整目录且列表无变化时，应保留之前勾选的未保存文章', async () => {
  const h = await setup({ids:[second.id]});
  assert.deepEqual([...h.plugin.selected],[second.id]);
  await h.plugin.fetchCatalog();
  assert.deepEqual(JSON.parse(h.files.get(manifest)).selection.ids,[second.id]);
});

test('06 标题在第 80 个 UTF-16 单元遇到表情符号时，索引仍应能生成', async () => {
  const long = article(100, '文'.repeat(79) + '🌞');
  const h = await setup({articles:[long],ids:[long.id]});
  h.files.set(index, archiveIndex(JSON.parse(h.files.get(manifest))));
  await h.plugin.saveSelected();
  assert.equal(h.plugin.completed, 1);
  assert.match(h.files.get(index),/已保存文字 \*\*1 条/,h.plugin.status);
});

test('07 已有笔记只改变 YAML 引号格式，不应阻断下一篇的归档', async () => {
  const edited = '---\narticle_id: ' + first.id + '\n---\n我的笔记';
  const h = await setup({extra:[[pathFor(first),edited]]});
  h.plugin.selected = new Set([first.id,second.id]);
  respond(h.plugin,page(101));
  await h.plugin.saveSelected();
  assert.equal(h.files.get(pathFor(first)),edited);
  assert.ok(h.files.has(pathFor(second)), h.plugin.status);
});

test('08 正文引用的微信文章链接也应剔除会话参数', async () => {
  const h = await setup({ids:[first.id]});
  respond(h.plugin,page(100,'<p>相关阅读：<a href="' + second.url + '&amp;pass_ticket=FAKE_VALUE">第二篇</a></p>'));
  await h.plugin.saveSelected();
  const markdown = h.files.get(pathFor(first));
  assert.match(markdown,/第二篇/);
  assert.ok(!markdown.includes('FAKE_VALUE'), '模拟参数被保存进 Markdown 正文链接');
});

test('对照 A 保持原入口不变，第一页限流后旧目录仍可用', async () => {
  const h = await setup({partial:true, ids:[second.id]});
  const old = h.files.get(manifest);
  h.plugin.readHistory = async () => { throw Object.assign(new Error('限流'),{code:'RATE_LIMITED'}); };
  await h.plugin.fetchCatalog();
  assert.equal(h.files.get(manifest),old);
  assert.deepEqual([...h.plugin.selected],[second.id]);
});

test('对照 B 正文只有一张有地址的图片，也应该允许保存', async () => {
  const h = await setup({ids:[first.id]});
  respond(h.plugin,page(100,'<img data-src="https://mmbiz.qpic.cn/test/0">'));
  await h.plugin.saveSelected();
  assert.equal(h.plugin.completed,1);
  assert.ok(h.files.get(pathFor(first)).includes('https://mmbiz.qpic.cn/test/0'));
});

test('对照 C 标题相同且唯一标识匹配，目录可正常完成', async () => {
  const h = await setup({articles:[first,article(999)]});
  await h.plugin.fetchCatalog();
  assert.equal(h.plugin.catalog.job.endpointExhausted,true);
  assert.equal(h.plugin.catalog.job.articles.length,2);
});

test('after a refresh, restore only matching unsaved IDs as each page arrives', async () => {
  const saved = article(102), fresh = article(103);
  const original = "---\narticle_id: '" + saved.id + "'\n---\n我的笔记";
  const h = await setup({ ids: [first.id, second.id, saved.id], articles: [first, second, saved],
    extra: [[pathFor(saved), original]] });
  const { plugin } = h;
  let firstPageSelection;
  plugin.readHistory = async (_account, _http, onPage) => {
    const pages = [{ offset: 0, nextOffset: 10 }];
    await onPage({ articles: [first, fresh], pages, unresolved: 0 });
    firstPageSelection = [...plugin.selected];
    plugin.selected.delete(first.id);
    await plugin.selectionChanged();
    const state = { articles: [first, fresh, second, saved], pages: [...pages, { offset: 10 }], unresolved: 0 };
    await onPage(state);
    return state;
  };
  await plugin.fetchCatalog();
  assert.deepEqual(firstPageSelection, [first.id]);
  assert.deepEqual([...plugin.selected], [second.id]);
  const job = JSON.parse(h.files.get(manifest));
  assert.equal(job.endpointExhausted, true);
  assert.equal(job.pendingSelectionIds, undefined);
  assert.deepEqual(job.selection.ids, [second.id]);
});

test('the last complete catalog and selections stay visible while a staged refresh awaits continuation', async () => {
  for (const clear of [false, true]) {
    const h = await setup({ ids: [second.id] });
    h.plugin.readHistory = async (_account, _http, onPage) => {
      await onPage({ articles: [first], pages: [{ offset: 0, nextOffset: 10 }], unresolved: 0 });
      throw Object.assign(new Error('temporary failure'), { code: 'NETWORK_ERROR' });
    };
    await h.plugin.fetchCatalog();
    const reopened = await pluginHarness({ settings: h.settings, initialFiles: h.files });
    const { plugin } = reopened;
    assert.deepEqual([...plugin.selected], [second.id]);
    assert.equal(plugin.catalog.job.articles.length, 2);
    assert.equal(plugin.catalog.job.endpointExhausted, true);
    assert.equal(plugin.catalog.canResumeRefresh, true);
    const partial = JSON.parse(h.files.get(base + '/归档记录.刷新中.json'));
    assert.deepEqual(partial.pendingSelectionIds, [second.id]);
    if (clear) {
      await plugin.open();
      await reopened.leaves[0].view.clearSelection.onclick();
    }
    respond(plugin, page(100));
    plugin.readHistory = async (_account, _http, onPage, resume) => enumerateHistory({
      initialArticles: resume.articles, initialPages: resume.pages, onPage,
      firstPage: { articles: [second], offset: 10, nextOffset: null, canContinue: false, messageCount: 1, unresolved: 0 },
    });
    await plugin.fetchCatalog();
    assert.equal(plugin.catalog.job.endpointExhausted, true);
    assert.deepEqual([...plugin.selected], clear ? [] : [second.id]);
  }
});

test('a short seed uses the canonical ID even if the title changed', async () => {
  const h = await setup({ articles: [article(100, '新标题')] });
  h.plugin.settings.articleUrl = 'https://mp.weixin.qq.com/s/short-seed';
  await h.plugin.fetchCatalog();
  assert.equal(h.plugin.catalog.job.seedArticleFound, true);
  assert.equal(h.plugin.catalog.job.endpointExhausted, true);
});

test('a genuine conflict skips one file, ignores article_id in prose and continues', async () => {
  const original = '---\narticle_id: "OTHER:100:1"\n---\narticle_id: "' + first.id + '"';
  const h = await setup({ ids: [first.id, second.id], extra: [[pathFor(first), original]] });
  respond(h.plugin, page(101));
  await h.plugin.saveSelected();
  assert.equal(h.files.get(pathFor(first)), original);
  assert.ok(h.files.has(pathFor(second)));
  assert.equal(h.plugin.completed, 1);
  assert.equal(h.plugin.catalog.job.results.find(r => r.id === first.id).code, 'FILE_CONFLICT');
  assert.deepEqual([...h.plugin.selected], [first.id]);
});

test('bulk save uses known paths and scans once if notes move after loading', async () => {
  const articles = Array.from({ length: 120 }, (_, i) => article(100 + i));
  for (const renamed of [false, 'before', 'after']) {
    const extra = articles.map(a => [pathFor(renamed ? { ...a, title: '旧标题' } : a),
      '---\narticle_id: ' + a.id + '\n---\n笔记']);
    const { plugin, vault, writes, files } = await setup({ articles, extra });
    if (renamed === 'after') {
      for (const [i, [path, text]] of extra.entries()) {
        files.delete(path);
        files.set(pathFor({ ...articles[i], title: '再次改名' }), text);
      }
    }
    const read = vault.read;
    let reads = 0, scans = 0, requests = 0;
    vault.read = async file => { if (file.path !== index && file.path !== manifest) reads++; return read(file); };
    const accountFiles = plugin.accountFiles.bind(plugin);
    plugin.accountFiles = folder => { scans++; return accountFiles(folder); };
    plugin.createHttp = () => ({ get: async () => { requests++; throw new Error('unexpected request'); } });
    plugin.selected = new Set(articles.map(a => a.id));
    await plugin.saveSelected();
    assert.equal(plugin.completed, articles.length);
    assert.equal(requests, 0);
    assert.equal(reads, articles.length);
    assert.equal(scans, renamed === 'after' ? 1 : 0);
    assert.equal(writes.filter(path => path === manifest).length, 2);
  }
});

test('new notes checkpoint in batches, recover after a crash, and flush on a network error', async () => {
  const articles = Array.from({ length: 125 }, (_, i) => article(100 + i));
  const h = await setup({ articles, ids: articles.map(a => a.id) });
  // This crash simulation needs a 50-note checkpoint followed by request 61.
  // Use a larger simulated batch here only. The production cap is tested separately.
  h.plugin.newBatch = () => ({ articles: 125 });
  let snapshot, calls = 0;
  h.plugin.createHttp = () => ({ get: async url => {
    calls++;
    if (calls === 58) snapshot = new Map(h.files);
    if (calls === 61) throw Object.assign(new Error('disconnected'), { code: 'NETWORK_ERROR' });
    return { body: page(new URL(url).searchParams.get('mid')) };
  } });
  await h.plugin.saveSelected();
  const stopped = JSON.parse(h.files.get(manifest));
  assert.equal(stopped.status, 'INCOMPLETE');
  assert.equal(stopped.results.length, 60);
  assert.equal(stopped.selection.saved, 60);
  assert.equal(h.writes.filter(path => path === manifest).length, 3);
  assert.equal(JSON.parse(snapshot.get(manifest)).results.length, 50);
  const restored = await pluginHarness({ settings: h.settings, initialFiles: snapshot });
  restored.plugin.newBatch = () => ({ articles: 125 });
  assert.equal(restored.plugin.savedIds.size, 57);
  assert.deepEqual([...restored.plugin.selected], articles.slice(57).map(a => a.id));
  const remaining = [];
  restored.plugin.createHttp = () => ({ get: async url => {
    remaining.push(url);
    return { body: page(new URL(url).searchParams.get('mid')) };
  } });
  await restored.plugin.saveSelected();
  assert.deepEqual(remaining, articles.slice(57).map(a => a.url));
  assert.equal(JSON.parse(restored.files.get(manifest)).results.length, 125);
});
