import { pluginHarness } from './plugin-harness.mjs';
import { noteName } from '../src/article-format.mjs';

export const root = '公众号归档', base = root + '/示例号';
export const manifest = base + '/归档记录.json', index = base + '/公众号归档索引.md';
export const account = { biz: 'TESTBIZ==', nickname: '示例号' };
export const article = mid => ({
  id: account.biz + ':' + mid + ':1', title: '测试文章 ' + mid,
  url: 'https://mp.weixin.qq.com/s?__biz=TESTBIZ%3D%3D&mid=' + mid + '&idx=1',
  publishedAt: '2026-11-07T03:00:01Z',
});
export const jobFor = count => ({
  account, scope: { type: 'history' }, source: article(1).url,
  articles: Array.from({ length: count }, (_, i) => article(count - i)),
  pages: [], results: [], selection: { ids: [] }, endpointExhausted: true,
});
export const page = (offset, articles, end = false) => ({
  offset, articles, canContinue: !end, nextOffset: end ? null : offset + 10, messageCount: articles.length, unresolved: 0,
});
export const notePath = article => base + '/' + noteName(article);
export const noteText = (article, text = '我的手写内容') => `---\narticle_id: "${article.id}"\n---\n${text}`;
export const body = (inner = '') => `<a id="js_name">示例号</a><div id="js_content"><p>模拟文章正文</p>${inner}</div>`;
export const fail = code => Object.assign(new Error(code), { code });

export async function setup(job, extra = [], { open = true, platform = 'win32' } = {}) {
  const settings = { articleUrl: job?.source || article(1).url, outputFolder: root, downloadImages: true,
    ...(job ? { lastCatalog: manifest, lastIndex: index } : {}) };
  const initialFiles = new Map([[root, null], [base, null], ...(job ? [[manifest, JSON.stringify(job)]] : []), ...extra]);
  const h = await pluginHarness({ settings, platform, initialFiles });
  h.requests = []; h.images = [];
  h.plugin.createHttp = () => ({ get: async url => { h.requests.push(url); return { body: body() }; } });
  h.plugin.createImages = () => ({ get: async url => {
    h.images.push(url);
    return { data: Buffer.from('test-image'), extension: 'png' };
  } });
  if (open) {
    await h.plugin.open();
    h.view = h.leaves[0].view;
  }
  return h;
}
