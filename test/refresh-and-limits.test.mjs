import { archiveIndex } from '../src/archive-index.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { enumerateHistory, HistoryProvider, parseArticle, WechatHttp } from '../src/core.mjs';
import { ImageClient } from '../src/article-format.mjs';
import { AlbumProvider } from '../src/album.mjs';
import { refreshPath } from '../src/catalog-storage.mjs';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { setup, jobFor, account, article, base, index, manifest, page, body, fail, notePath, noteText } from '../test-support/archive-fixtures.mjs';

const firstTen = Array.from({ length: 10 }, (_, i) => article(122 - i));
const stage = refreshPath(manifest);
function breakRefresh(h, code) {
  h.plugin.readHistory = async (_account, _http, onPage) => enumerateHistory({
    firstPage: page(0, firstTen), onPage,
    fetchPage: async () => {
      if (code === 'CANCELLED') h.plugin.stopTask();
      throw fail(code);
    },
  });
}

test('完整刷新中断时，原目录、索引、笔记和选择在重启后完整可见', async () => {
  for (const code of ['RATE_LIMITED', 'VERIFICATION_REQUIRED', 'NETWORK_ERROR', 'CANCELLED', 'PAGE_LIMIT']) {
    const job = jobFor(120);
    job.selection.ids = [article(9).id];
    const path = notePath(article(1));
    const h = await setup(job, [[index, '已有索引'], [path, noteText(article(1))]]);
    const before = h.files.get(manifest);
    breakRefresh(h, code);
    await h.plugin.fetchCatalog();
    assert.equal(h.files.get(manifest), before, code);
    assert.equal(h.files.get(index), '已有索引');
    assert.equal(h.files.get(path), noteText(article(1)));
    assert.equal(h.plugin.catalog.job.articles.length, 120);
    assert.equal(h.plugin.historyConnection, null);
    assert.equal(JSON.parse(h.files.get(stage)).articles.length, 10);
    const reopened = await pluginHarness({ settings: h.settings, initialFiles: h.files });
    await reopened.plugin.open();
    assert.equal(reopened.plugin.catalog.job.articles.length, 120);
    assert.deepEqual([...reopened.plugin.selected], job.selection.ids);
    assert.equal(reopened.leaves[0].view.startButton.textContent, '继续刷新');
    assert.equal(reopened.plugin.localTasks().length, 1);
    assert.equal(reopened.networkAttempts, 0);
  }
});

test('恢复暂存刷新从断点继续，只有验证完成后才替换目录和清理本次进度', async () => {
  const job = jobFor(120);
  job.selection.ids = [article(25).id];
  const h = await setup(job, [[index, archiveIndex(job)]]);
  breakRefresh(h, 'PAGE_LIMIT');
  await h.plugin.fetchCatalog();
  const reopened = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  const p = reopened.plugin;
  p.createHttp = () => ({ get: async () => ({ body: body() }) });
  let cursor;
  p.readHistory = async (_a, _http, onPage, resume) => {
    cursor = resume?.nextOffset;
    assert.equal(reopened.files.get(index), archiveIndex(job));
    return enumerateHistory({ firstPage: page(10, jobFor(112).articles, true),
      initialArticles: resume.articles, initialPages: resume.pages, onPage });
  };
  await p.fetchCatalog();
  assert.equal(cursor, 10);
  assert.equal(p.catalog.job.articles.length, 122);
  assert.equal(p.catalog.job.endpointExhausted, true);
  assert.equal(reopened.files.has(stage), false);
  assert.deepEqual([...p.selected], job.selection.ids);
  const after = JSON.parse(reopened.files.get(manifest));
  assert.equal(after.articles.length, 122);
  assert.deepEqual(after.pendingNewIds, [article(122).id, article(121).id]);
  assert.match(reopened.files.get(index), /122 条/);
});

test('未解析条目、入口文章缺失和新记录写入失败均保留上个完整快照', async () => {
  for (const code of ['unresolved', 'seed', 'write']) {
    const h = await setup(jobFor(120), [[index, '已有索引']]);
    const old = h.files.get(manifest);
    if (code === 'write') {
      const modify = h.vault.modify;
      h.vault.modify = async (file, text) => {
        if (file.path === manifest) throw new Error('disk full');
        await modify(file, text);
      };
    }
    h.plugin.readHistory = async (_a, _http, onPage) => enumerateHistory({
      firstPage: { ...page(0, [article(2), article(code === 'seed' ? 3 : 1)], true),
        unresolved: code === 'unresolved' ? 1 : 0 }, onPage,
    });
    await h.plugin.fetchCatalog();
    assert.equal(h.files.get(manifest), old, code); assert.equal(h.files.get(index), '已有索引');
    assert.equal(h.plugin.catalog.job.articles.length, 120, code);
    assert.equal(h.plugin.catalog.job.endpointExhausted, true, code);
  }
});

test('在完整刷新进行中改动勾选不会把部分结果覆盖到旧目录，手动从头刷新会忽略旧断点', async () => {
  const h = await setup(jobFor(120), [[index,'旧索引']]);
  h.plugin.readHistory = async (_account, _http, onPage) => enumerateHistory({
    firstPage: page(0, firstTen), onPage,
    fetchPage: async () => {
      const choice = h.view.rowControls[2].checkbox;
      choice.checked = true;
      await choice.onchange();
      assert.equal(JSON.parse(h.files.get(manifest)).articles.length, 120);
      assert.equal(h.view.saveButton.disabled, true);
      throw fail('NETWORK_ERROR');
    },
  });
  await h.plugin.fetchCatalog();
  assert.deepEqual([...h.plugin.selected], [article(120).id]);
  assert.equal(JSON.parse(h.files.get(manifest)).articles.length, 120);
  let fresh;
  h.plugin.readHistory = async (_account, _http, onPage, resume) => {
    fresh = !resume;
    return enumerateHistory({ firstPage: page(0, jobFor(121).articles,true), onPage });
  };
  await h.view.restart.onclick();
  assert.equal(fresh,true);
  assert.equal(h.plugin.catalog.job.articles.length,121);
  assert.deepEqual([...h.plugin.selected],[article(120).id]);
});

test('启用分批保存，30 篇后暂停，重新打开后只请求余下 5 篇', async () => {
  const job = jobFor(35);
  job.selection.ids = job.articles.map(a => a.id);
  const h = await setup(job);
  await h.plugin.saveSelected({ limit: 30 });
  assert.equal(h.requests.length,30);
  assert.equal(h.plugin.catalog.job.status, 'PAUSED');
  assert.equal(h.plugin.catalog.job.error.code, 'BATCH_LIMIT');
  assert.equal(h.plugin.selected.size, 5);
  const reopened = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  assert.deepEqual([...reopened.plugin.selected], job.selection.ids.slice(30));
  reopened.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: body() }; } });
  await reopened.plugin.saveSelected();
  assert.equal(reopened.plugin.completed, 5);
  assert.deepEqual(h.requests, job.articles.map(a => a.url));
  assert.equal(reopened.networkAttempts, 0);
});

test('模拟 429、带 Retry-After 的 503、403 和验证页，全链路立即停止', async () => {
  const url = article(1).url;
  for (const status of [429,503,403]) {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return new Response('blocked', { status, headers: { 'Retry-After': '3600' } });
    };
    const code = status === 403 ? 'VERIFICATION_REQUIRED' : 'RATE_LIMITED';
    await assert.rejects(new WechatHttp({ fetchImpl }).get(url), { code });
    await assert.rejects(new ImageClient(fetchImpl).get('https://mmbiz.qpic.cn/1'), { code });
    assert.equal(calls,2);
  }
  assert.throws(() => parseArticle('访问过于频繁，请稍后重试',url), { code:'RATE_LIMITED' });
  assert.throws(() => parseArticle('环境异常，请完成验证',url), { code:'VERIFICATION_REQUIRED' });
  assert.doesNotThrow(() => parseArticle(body('本篇介绍访问过于频繁的错误'),url));
  const provider = new HistoryProvider({ get: async () => ({ body: '<div id="js_verify">安全验证</div>' }) });
  await assert.rejects(provider.page(account.biz, {}, 0), { code: 'VERIFICATION_REQUIRED' });
});

test('遇到图片限流后不再请求正文或其它图片，重启和重新聚焦也不会自动续传', async () => {
  const job = jobFor(5);
  job.selection.ids = job.articles.map(a => a.id);
  const h = await setup(job);
  const until = Date.now() + 3600000;
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: body('<img data-src="https://mmbiz.qpic.cn/1"><img data-src="https://mmbiz.qpic.cn/2">') };
  } });
  h.plugin.createImages = () => ({ get: async url => {
    h.images.push(url);
    throw Object.assign(fail('RATE_LIMITED'), { details: { until } });
  } });
  await h.plugin.saveSelected();
  assert.equal(h.images.length, 1);
  assert.equal(h.requests.length, 1);
  assert.equal(h.settings.pausedUntil, until);
  assert.equal(h.plugin.selected.size, 4);
  assert.equal(h.plugin.catalog.resultsById.get(job.articles[0].id).failedImageIds.length, 2);
  const resumed = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  const p = resumed.plugin;
  p.createHttp = h.plugin.createHttp;
  p.createImages = h.plugin.createImages;
  await p.retryHistoryConnection(true);
  await p.saveSelected(); await p.fetchCatalog(); await p.saveSingleArticle(); await p.checkUpdates();
  assert.equal(h.requests.length, 1); assert.equal(h.images.length, 1);
  assert.match(p.status, /手动继续/);
  await p.checkIntegrity();
  assert.equal(p.catalog.audit.checked, 1);
  assert.equal(resumed.networkAttempts, 0);
});

test('初次拉取合集 20 页自动暂停，点击继续只复核首页并恢复游标，后续限流不改动已完成目录', async () => {
  const url = 'https://mp.weixin.qq.com/mp/appmsgalbum?__biz=TESTBIZ%3D%3D&album_id=12345';
  const h = await setup(null);
  h.plugin.settings.articleUrl = url;
  let limited = false;
  h.plugin.createHttp = () => ({ get: async input => {
    const cursor = Number(new URL(input).searchParams.get('begin_msgid') || 0);
    h.requests.push(cursor);
    if (limited && cursor > 0) throw fail('RATE_LIMITED');
    const id = cursor + 1, item = article(id);
    return { body: JSON.stringify({ ret: 0, getalbum_resp: {
      base_info: { nickname: account.nickname, title: '例集', article_count: 23 },
      article_list: [{ msgid: String(id), itemidx: '1', title: item.title, url: item.url }],
      continue_flag: id < 23 ? 1 : 0,
    } }) };
  } });
  await h.plugin.fetchCatalog();
  assert.equal(h.requests.length,20); assert.equal(h.plugin.catalog.job.articles.length,20);
  assert.equal(h.plugin.catalog.job.endpointExhausted,false);
  await h.plugin.fetchCatalog();
  assert.deepEqual(h.requests.slice(20),[0,20,21,22]);
  assert.equal(h.plugin.catalog.job.articles.length,23);
  assert.equal(h.plugin.catalog.job.endpointExhausted,true);
  const path = base + '/合集-12345-归档记录.json', previous = h.files.get(path);
  limited = true;
  await h.plugin.fetchCatalog();
  assert.equal(h.files.get(path),previous);
  assert.equal(h.plugin.catalog.job.articles.length,23);
  assert.equal(h.networkAttempts,0);
});
test('即使 HTTP 200 或返回码混杂，也优先识别验证和限流，不把文章标题当成风控', async () => {
  const cases = [
    [{ ret: -3, base_resp: { ret: 200014 } }, 'RATE_LIMITED'],
    [{ ret: -3, base_resp: { err_msg: '操作过于频繁，请稍后重试' } }, 'RATE_LIMITED'],
    [{ ret: 0, errmsg: 'freq control' }, 'RATE_LIMITED'],
    [{ ret: -3, msg: '请进行验证' }, 'VERIFICATION_REQUIRED'],
  ];
  for (const [data, code] of cases) {
    const text = JSON.stringify(data);
    const http = { get: async () => ({ body: text }) };
    await assert.rejects(new HistoryProvider(http).page(account.biz, {}, 0), { code });
    await assert.rejects(new AlbumProvider(http).page({ source: article(1).url }), { code });
    assert.throws(() => parseArticle(text, article(1).url), { code });
    const client = new ImageClient(async () => new Response(text, { headers: { 'Content-Type': 'application/json' } }));
    await assert.rejects(client.get('https://mmbiz.qpic.cn/test'), { code });
  }
  const provider = new HistoryProvider({ get: async () => ({ body: JSON.stringify({
    ret: 0, can_msg_continue: 0, general_msg_list: { list: [] }, title: '介绍操作频繁、验证和频率超限',
  }) }) });
  assert.equal((await provider.page(account.biz, {}, 0)).messageCount, 0);
});

test('验证码跳转、图片返回网页、空图片和图片跳转预算都在下一次请求前处理', async () => {
  const cdn = 'https://mmbiz.qpic.cn/test';
  let requests = 0;
  const challenge = async () => {
    requests++;
    return new Response('', { status: 302, headers: { Location: 'https://mp.weixin.qq.com/mp/wappoc_appmsgcaptcha' } });
  };
  await assert.rejects(new WechatHttp({ fetchImpl: challenge, intervalMs: 0 }).get(article(1).url), { code: 'VERIFICATION_REQUIRED' });
  await assert.rejects(new ImageClient(challenge).get(cdn), { code: 'VERIFICATION_REQUIRED' });
  assert.equal(requests, 2);
  for (const [text, type, code] of [
    ['<h1>访问太频繁</h1>', 'text/html; charset=utf-8', 'RATE_LIMITED'],
    ['<p>check</p>', 'text/html', 'VERIFICATION_REQUIRED'],
    ['', 'image/png', 'IMAGE_EMPTY'],
  ]) {
    const client = new ImageClient(async () => new Response(text, { headers: { 'Content-Type': type } }));
    await assert.rejects(client.get(cdn), { code });
  }
  const redirect = new ImageClient(async () => {
    requests++;
    return new Response('', { status: 302, headers: { Location: cdn + '2' } });
  });
  const h = await setup(null);
  await assert.rejects(h.plugin.saveImage(base, redirect, cdn, { ...h.plugin.newBatch(), images: 1 }), { code: 'BATCH_LIMIT' });
  assert.equal(requests, 3);
  assert.equal(h.writes.length, 0);
});

test('单篇超过图片预算会暂停并复用已下载的 150 张，不会重复下载或提前处理下一篇', async () => {
  const job = jobFor(2);
  job.selection.ids = job.articles.map(a => a.id);
  const h = await setup(job);
  const html = body(Array.from({ length:151 }, (_, i) => '<img data-src="https://mmbiz.qpic.cn/test/' + i + '">').join(''));
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: url === job.articles[0].url ? html : body() };
  } });
  await h.plugin.saveSelected();
  assert.equal(h.images.length, 150);
  assert.deepEqual(h.requests, [job.articles[0].url]);
  assert.equal(h.plugin.catalog.job.error.code, 'BATCH_LIMIT');
  assert.equal(h.plugin.selected.size, 1);
  assert.match(h.files.get(notePath(job.articles[0])), /模拟文章正文/);
  await h.plugin.retryImages();
  assert.equal(h.requests.length, 1, 'Body must not be downloaded twice');
  await h.plugin.saveSelected();
  assert.equal(h.images.length, 151);
  assert.equal(new Set(h.images).size, 151);
  assert.equal(h.plugin.savedIds.size, 2);
  assert.equal(h.plugin.selected.size, 0);
  assert.equal(h.networkAttempts, 0);
});

test('达到 429 冷却下限后仍只允许用户手动恢复，验证信号立即停止当前批次', async () => {
  for (const code of ['RATE_LIMITED', 'VERIFICATION_REQUIRED']) {
    const job = jobFor(3);
    job.selection.ids = job.articles.map(a => a.id);
    const h = await setup(job);
    const before = Date.now();
    h.plugin.createHttp = () => ({ get: async url => {
      h.requests.push(url);
      if (h.requests.length === 2) throw Object.assign(fail(code), { details: { until: before + 1000 } });
      return { body: body() };
    } });
    await h.plugin.saveSelected();
    assert.equal(h.plugin.savedIds.size, 1);
    assert.equal(h.plugin.selected.size, 2);
    assert.equal(h.requests.length, 2);
    assert.equal(h.plugin.historyConnection, null);
    if (code === 'RATE_LIMITED') {
      assert.ok(h.settings.pausedUntil >= before + 15 * 60_000);
      await h.plugin.saveSelected();
      assert.equal(h.requests.length, 2);
      h.plugin.settings.pausedUntil = Date.now() - 1;
    }
    await h.plugin.retryHistoryConnection(true);
    assert.equal(h.requests.length, 2);
    await h.plugin.saveSelected();
    assert.equal(h.requests.length, 4);
    assert.equal(h.plugin.savedIds.size, 3);
    assert.equal(h.networkAttempts, 0);
  }
});
test('连续 30 篇失败不会挤占下一批的正文额度，重启后仅处理未尝试的 5 篇', async () => {
  const job = jobFor(35);
  job.selection.ids = job.articles.map(a => a.id);
  const h = await setup(job);
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url);
    return { body: '<html>暂时无法取得正文</html>' };
  } });
  await h.plugin.saveSelected({ limit: 30 });
  assert.equal(h.requests.length, 30);
  assert.equal(h.plugin.selected.size, 5);
  const reopened = await setup(job, [...h.files]);
  assert.deepEqual([...reopened.plugin.selected], job.selection.ids.slice(30));
  await reopened.plugin.saveSelected();
  assert.deepEqual(reopened.requests, job.articles.slice(30).map(a => a.url));
  assert.equal(reopened.view.stats.retryable, 30);
  assert.equal(reopened.networkAttempts, 0);
});

test('手动重试一整批仍失败时，下一次重试优先处理还没轮到的条目', async () => {
  const job = jobFor(35);
  job.results = job.articles.map(a => ({ id: a.id, status: 'failed', code: 'BODY_UNAVAILABLE' }));
  const h = await setup(job);
  h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: '<html>无法读取</html>' }; } });
  await h.plugin.saveSelected({ retryFailed: true, limit: 30 });
  assert.equal(h.requests.length, 30);
  const reopened = await setup(job, [...h.files]);
  await reopened.plugin.saveSelected({ retryFailed: true });
  assert.deepEqual(reopened.requests, job.articles.slice(30).map(a => a.url));
  assert.equal(reopened.view.stats.retryable, 30);
  assert.equal(reopened.plugin.catalog.job.retryArticleFrom, undefined);
  assert.equal(reopened.networkAttempts, 0);
});
test('换用同公众号的新入口，第二页中断时按刷新记录恢复旧目录，对其他粘贴链接不串号', async () => {
  const job = jobFor(120);
  job.selection.ids = [article(3).id];
  const h = await setup(job, [[index, '旧索引']]);
  const old = h.files.get(manifest);
  const newSource = article(99).url;
  await h.view.urlInput.change(newSource);
  assert.equal(h.plugin.catalog, null);
  breakRefresh(h, 'RATE_LIMITED');
  await h.plugin.fetchCatalog();
  assert.equal(h.plugin.catalog.job.articles.length, 120);
  assert.equal(h.plugin.catalogMatchesSettings(), true);
  assert.equal(h.files.get(index), '旧索引');
  assert.equal(h.files.get(manifest), old);
  const restored = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  assert.equal(restored.plugin.catalog.job.articles.length, 120);
  assert.equal(restored.plugin.catalog.job.source, newSource);
  assert.equal(restored.plugin.catalog.canResumeRefresh, true);
  assert.deepEqual([...restored.plugin.selected], job.selection.ids);
  assert.equal(restored.networkAttempts, 0);
  const other = await pluginHarness({ settings: { ...h.settings, articleUrl: article(4).url }, initialFiles: h.files });
  assert.equal(other.plugin.catalog, null);
});
test('服务异常和响应流中断时停止，保留当前文章，不自动重试下一篇', async () => {
  for (const code of ['SERVICE_UNAVAILABLE', 'NETWORK_ERROR']) {
    const job = jobFor(4);
    job.selection.ids = job.articles.map(a => a.id);
    const h = await setup(job);
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      if (code === 'SERVICE_UNAVAILABLE') return new Response('unavailable', { status: 502 });
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error('reset')); } }));
    };
    h.plugin.createHttp = () => new WechatHttp({ fetchImpl, intervalMs: 0 });
    await h.plugin.saveSelected();
    assert.equal(calls, 1);
    assert.equal(h.plugin.catalog.job.error.code, code);
    assert.equal(h.plugin.selected.size, job.articles.length);
    assert.equal(h.networkAttempts, 0);
  }
});
