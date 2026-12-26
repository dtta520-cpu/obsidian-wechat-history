import { noteName } from './article-format.mjs';
export const localDate = value => value ? new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10) : '未知';
export function archiveIndex(job) {
  const articles = job.articles;
  const results = new Map(job.results.map(item => [item.id, item]));
  const saved = articles.filter(item => ['saved', 'existing'].includes(results.get(item.id)?.status)).length;
  const privateCount = articles.filter(item => results.get(item.id)?.code === 'ARTICLE_PRIVATE').length;
  const pending = articles.filter(item => !results.get(item.id) || results.get(item.id)?.status === 'missing').length;
  const failed = articles.length - saved - privateCount - pending;
  const dates = articles.map(item => item.publishedAt).filter(Boolean).sort();
  const escape = value => value.replace(/[\[\]\\\r\n]/g, ' ');
  const album = job.scope?.type === 'album' ? job.scope : null;
  const single = job.scope?.type === 'single';
  return [
    `# ${job.account.nickname} · ${album ? escape(album.title) : single ? '单篇归档' : '公众号归档'}`, '',
    ...(album ? [`[打开原合集](${album.url})`, '', '以下仅包含本合集的文章，保留合集中的排列顺序。', ''] : []),
    ...(!single ? [job.endpointExhausted
      ? '目录状态：接口已遍历至末页；不代表包含公众号曾发布的全部文章。'
      : job.directoryStatus === 'FETCHING'
        ? '> 正在拉取目录：以下为已取得的部分条目，目录尚未完整，可在面板中勾选。'
        : '> 部分目录：拉取已停止或中断，尚未完整。以下文章仍可勾选保存；保存正文不会补全目录。', ''] : []),
    `${single ? '单篇保存记录' : album ? '合集目录' : '历史目录'}共 **${articles.length} 条**，已保存文字 **${saved} 条**，未保存 **${pending} 条**，作者隐私限制 **${privateCount} 条**，其他待补齐 **${failed} 条**。`, '',
    single ? '这里只记录使用者逐篇提交的文章，不代表公众号完整历史目录。' : '正文按使用者勾选保存；未保存的目录条目仅保留原文入口，不代表下载失败。', '',
    `发布时间范围（北京时间）：${localDate(dates[0])} 至 ${localDate(dates.at(-1))}。`, '',
    single ? '文章删除、作者限制或验证要求可能导致保存失败；可重新粘贴链接重试。音视频保留原文入口，不下载本体或转写。' : `范围为微信${album ? '合集' : '历史'}接口当前可枚举的内容，不保证包含已删除、无权访问或未列入目录的文章。音视频保留原文入口；音频帖保存页面文字介绍，不含音频本体或转写。`, '',
    ...articles.map(article => {
      const item = results.get(article.id);
      const available = item && ['saved', 'existing'].includes(item.status);
      const file = available && (item.file || noteName(article));
      // A legacy path truncated inside an emoji must not break the entire index.
      const target = file && !/[\ud800-\udfff]/u.test(file)
        ? encodeURIComponent(file).replace(/\(/g, '%28').replace(/\)/g, '%29') : article.url;
      const suffix = available ? item.warnings?.includes('AUDIO_ORIGINAL_ONLY') ? ' — 音频介绍，收听请打开原文' : '' : item?.code === 'ARTICLE_PRIVATE' ? ' — 作者隐私设置限制，仅保留原文入口' : !item || item.status === 'missing' ? ' — 未保存，可在归档面板勾选' : ' — 正文待补齐';
      return `- ${localDate(article.publishedAt)} [${escape(article.title)}](${target})${suffix}`;
    }), '',
  ].join('\n');
}
