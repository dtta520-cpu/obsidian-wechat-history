import test from 'node:test';
import assert from 'node:assert/strict';
import { pluginHarness } from '../test-support/plugin-harness.mjs';
import { base, index, manifest, setup, jobFor, notePath, noteText, body, fail } from '../test-support/archive-fixtures.mjs';
import { imageKey, localEmbeds } from '../src/retry-images.mjs';

const cdn = 'https://mmbiz.qpic.cn/test/';
const name = imageKey(cdn + '1') + '.png';
const imagePath = base + '/附件/' + name;
const local = '![图|640](附件/' + name + ')';
const img = (id = '1') => '<img data-src="' + cdn + id + '">';
const record = h => JSON.parse(h.files.get(manifest));

test('同图跨文章和批次复用，重复的失败链接每批也只请求一次', async () => {
  const job = jobFor(4);
  const h = await setup(job);
  h.plugin.createHttp = () => ({ get: async () => ({ body: body(img() + img() + img('bad')) }) });
  h.plugin.createImages = () => ({ get: async url => {
    h.images.push(url);
    if (url.endsWith('bad')) throw fail('IMAGE_HTTP_ERROR');
    return { extension: 'png', data: Buffer.from('ok') };
  } });
  h.plugin.selected = new Set(job.articles.slice(0, 3).map(a => a.id));
  await h.plugin.saveSelected();
  assert.deepEqual(h.images, [cdn + '1', cdn + 'bad']);
  assert.equal(h.view.metrics.images.textContent, '1');
  assert.equal(h.writes.filter(p => p === imagePath).length, 1);
  for (const a of job.articles.slice(0, 3)) assert.equal(localEmbeds(h.files.get(notePath(a))).length, 2);
  h.plugin.selected.add(job.articles[3].id);
  await h.plugin.saveSelected();
  assert.deepEqual(h.images, [cdn + '1', cdn + 'bad', cdn + 'bad']);
  assert.equal(record(h).results.length, 4);
  assert.ok(!h.files.get(manifest).includes(cdn));
  assert.equal(h.networkAttempts, 0);
});

test('跨重启识别去掉指纹的手动改名笔记，只承认同公众号文件夹内的 YAML 来源', async () => {
  const job = jobFor(3), [a, b, c] = job.articles;
  const renamed = base + '/标题随意修改.md';
  const h = await setup(job, [[renamed, noteText(a)], [base + '/用户批注.md', '正文\narticle_id: ' + b.id],
    ['公众号归档/另一个号', null], ['公众号归档/另一个号/文件.md', noteText(c)]]);
  assert.deepEqual([...h.plugin.savedIds], [a.id]);
  h.plugin.selected.add(a.id);
  await h.plugin.saveSelected();
  assert.deepEqual(h.requests, []);
  assert.equal(h.files.get(renamed), noteText(a));
  assert(!h.files.has(notePath(a)));
  assert.match(h.files.get(index), new RegExp(encodeURIComponent('标题随意修改.md')));
  const restored = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  assert.deepEqual([...restored.plugin.savedIds], [a.id]);
});

test('完整性检查离线、只读，发现缺失、重复、冲突、重命名和缺图，明确操作后才重建索引', async () => {
  const job = jobFor(6);
  const [a, b, c, d, e] = job.articles;
  job.results = [a, b, c, d, e].map(item => ({ id: item.id, file: notePath(item).split('/').at(-1), status: 'saved' }));
  const renamed = base + '/改名.md';
  const h = await setup(job, [
    [renamed, noteText(a)], [notePath(b), noteText(b)], [base + '/重复.md', noteText(b)],
    [notePath(d), noteText(d, local + '\n' + local)], [notePath(e), noteText({ id: 'OTHER:100:1' })],
  ]);
  const prior = new Map(h.files);
  await h.view.inspect.onclick();
  assert.deepEqual(h.requests, []); assert.deepEqual(h.images, []); assert.deepEqual(h.files, prior);
  const report = h.plugin.catalog.audit;
  assert.equal(report.missingNotes, 1); assert.equal(report.missingImages, 1);
  assert.equal(report.duplicates, 1); assert.equal(report.conflicts, 1); assert.equal(report.renamed, 1);
  h.view.chooseStatus('duplicate');
  assert.deepEqual(Array.from(h.view.rowControls, item => item.article.id), [b.id]);
  h.view.chooseStatus('missing');
  assert.deepEqual(Array.from(h.view.rowControls, item => item.article.id), [c.id]);
  h.view.chooseStatus('problem');
  assert.equal(h.view.rowControls.length, 4);
  assert.equal(h.view.metrics.images.textContent, '0');
  await h.view.rebuild.onclick();
  assert.deepEqual(h.writes, [], 'preview is read only');
  await h.view.preview.confirm.onclick();
  assert.deepEqual(h.writes, [index, manifest]);
  assert.match(h.files.get(index), /待补图笔记 \*\*1 篇/);
  assert.match(h.files.get(index), /重复笔记（2 份）/);
  assert.ok(h.files.get(index).includes(encodeURIComponent('重复.md')));
  assert.match(h.files.get(index), /笔记来源冲突/);
  assert.match(h.files.get(index), /本地笔记缺失/);
  assert.match(h.files.get(index), /缺少 1 个附件/);
  assert.equal(record(h).results.find(r => r.id === a.id).file, '改名.md');
  for (const [p, contents] of prior) if (p !== manifest) assert.equal(h.files.get(p), contents);
  const restored = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  assert.equal(restored.plugin.catalog.resultsById.get(d.id).missingImages.length, 1);
  assert.equal(restored.plugin.catalog.resultsById.get(b.id).duplicateFiles.length, 1);
  assert.equal(h.networkAttempts, 0);
});

test('补回 0.6.0 本地附件只下载匹配指纹，保留改名、批注、不同来源图片和笔记的原始字节', async () => {
  const job = jobFor(2), [a,b] = job.articles;
  const original = noteText(a, '我的批注\r\n' + local + '\n![640](https://mmbiz.qpic.cn/custom)\n');
  const other = noteText(b, local);
  const h = await setup(job, [[base + '/新名字.md', original], [notePath(b), other]]);
  await h.plugin.checkIntegrity();
  assert.equal(h.plugin.catalog.audit.missingImages, 1);
  assert.equal(h.plugin.catalog.audit.affected, 2);
  h.plugin.createHttp = () => ({ get: async url => {
    h.requests.push(url); return { body: body(img('unrelated') + img() + img()) };
  } });
  await h.view.retryImages.onclick();
  assert.equal(h.requests.length, 0);
  await h.view.preview.confirm.onclick();
  assert.deepEqual(h.images, [cdn + '1']);
  assert.deepEqual(h.requests, [a.url]);
  assert.ok(h.files.has(imagePath));
  assert.equal(h.files.get(base + '/新名字.md'), original);
  assert.equal(h.files.get(notePath(b)), other);
  assert.equal(h.view.retryImages.disabled, true);
  assert.equal(h.view.metrics.images.textContent, '1');
  assert.equal(h.plugin.transfer.downloaded, 1);
  assert.ok(!h.files.get(manifest).includes(cdn));
  assert.equal(h.networkAttempts, 0);
});

test('补图遇到其他文章、笔记被编辑或原图已撤下时，不误改用户内容或清除未完成项', async () => {
  for (const mode of ['wrong-id','changed','removed']) {
    const job = jobFor(1), [a] = job.articles;
    const original = noteText(a, local);
    const h = await setup(job, [[notePath(a), original]]);
    await h.plugin.checkIntegrity();
    h.plugin.createHttp = () => ({ get: async () => {
      if (mode === 'changed') h.files.set(notePath(a), original + '\n修改');
      return { body: (mode === 'wrong-id' ? '<script>var mid="99";</script>' : '')
        + body(mode === 'removed' ? img('other') : img()) };
    } });
    await h.plugin.retryImages();
    assert.equal(h.files.get(notePath(a)), original + (mode === 'changed' ? '\n修改' : ''));
    assert.equal(h.plugin.catalog.resultsById.get(a.id).missingImages.length, 1, mode);
    if (mode !== 'changed') assert.deepEqual(h.images, []);
  }
});

test('代码、YAML 和普通链接不会误判为缺失图片，识别带宽度的 Wiki 和 Markdown 附件', () => {
  const sample = ['---', 'title: "' + local + '"', '---', '~~~', local, '~~~', '`' + local + '`',
    '[链接](附件/' + name + ')', '![640](../附件/' + name + ')', '![640](附件/自选图片.jpg)',
    '![[附件/' + name + '|240]]', '![640](' + encodeURIComponent('附件') + '/' + name + ')'].join('\n');
  const refs = localEmbeds(sample);
  assert.equal(refs.length, 2);
  for (const ref of refs) assert.equal(sample.slice(ref.start, ref.end), name);
});

test('停止本地检查不应用部分结果，重建索引拒绝覆盖普通用户文件', async () => {
  const job = jobFor(1), [a] = job.articles;
  const h = await setup(job, [[notePath(a), noteText(a)], [index, '私人笔记']]);
  const read = h.vault.read;
  h.vault.read = async file => { h.plugin.stopTask(); return read(file); };
  await h.plugin.checkIntegrity();
  assert.equal(h.plugin.catalog.audit, undefined);
  h.vault.read = read;
  await h.plugin.checkIntegrity();
  await h.plugin.rebuildIndex();
  assert.equal(h.files.get(index), '私人笔记'); assert.deepEqual(h.writes, []);
  assert.deepEqual(h.requests, []);
});
test('重复笔记的副本缺图也会被发现，补图不修改任何一份，冲突的旧路径也不会重复建笔记', async () => {
  const job = jobFor(2), [a, b] = job.articles;
  job.results = [{ id: b.id, status: 'saved', file: '已改名.md' }];
  const h = await setup(job, [
    [notePath(a), noteText(a)], [base + '/第二份.md', noteText(a, local)],
    [base + '/已改名.md', noteText({ id:'OTHER:1:1' })],
  ]);
  await h.plugin.checkIntegrity();
  assert.equal(h.plugin.catalog.audit.duplicates, 1);
  assert.equal(h.plugin.catalog.audit.missingImages, 1);
  assert.equal(h.plugin.catalog.audit.conflicts, 1);
  const initial = new Map(h.files);
  await h.plugin.retryImages();
  assert.deepEqual(h.files, initial);
  assert.match(h.plugin.status, /先处理重复笔记/);
  h.plugin.selected.add(b.id);
  await h.plugin.saveSelected();
  assert.equal(h.plugin.catalog.resultsById.get(b.id).code, 'FILE_CONFLICT');
  assert.ok(!h.files.has(notePath(b)));
  assert.equal(h.requests.length + h.images.length, 0);
});

test('旧路径的来源变化、过期元数据以及无关文件读取失败不会触发重复下载', async () => {
  const job = jobFor(2), [a, b] = job.articles;
  const h = await setup(job);
  const renamed = base + '/手动改名.md';
  const broken = base + '/暂不可读.md';
  h.files.set(renamed, noteText(a)); h.files.set(broken, '未同步');
  h.app.metadataCache = { getFileCache: () => ({ frontmatter: { article_id: 'OLD:1:1' } }) };
  const read = h.vault.read;
  h.vault.read = async file => {
    if (file.path === broken) throw new Error('unreadable');
    return read(file);
  };
  h.plugin.selected.add(a.id); h.plugin.selected.add(b.id);
  await h.plugin.saveSelected();
  assert.equal(h.plugin.savedIds.size, 2);
  assert.equal(h.plugin.catalog.resultsById.get(a.id).file, '手动改名.md');
  assert.equal(h.files.has(notePath(a)), false);
  assert.deepEqual(h.requests, [b.url]);
  await h.plugin.checkIntegrity();
  assert.equal(h.plugin.catalog.audit.unreadable, 1);
  await h.plugin.rebuildIndex();
  assert.match(h.plugin.status, /记录与索引已更新/);
});

test('大目录补图产生新记录版本后，之前只存在勾选文件中的选择仍能恢复', async () => {
  const job = jobFor(500), [a,b] = job.articles;
  const h = await setup(job, [[notePath(a), noteText(a, local)]]);
  await h.plugin.checkIntegrity();
  h.plugin.selected.add(b.id);
  await h.plugin.selectionChanged();
  h.plugin.createHttp = () => ({ get: async () => ({ body: body(img()) }) });
  await h.plugin.retryImages();
  const restored = await pluginHarness({ settings: h.settings, initialFiles: h.files });
  assert.deepEqual([...restored.plugin.selected], [b.id]);
  assert.ok(h.files.has(imagePath));
  assert.equal(h.networkAttempts, 0);
});
