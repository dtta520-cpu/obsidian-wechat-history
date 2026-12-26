import { noteName } from './article-format.mjs';
import { localDate, catalogStats, needsImages, resultMap } from './catalog-tools.mjs';
export { localDate };

// Only relative note paths inside the current account may be used in links.
export function validNotePath(file) {
  return typeof file === 'string' && /\.md$/i.test(file) && !/[:\\\x00-\x1f\ud800-\udfff]/u.test(file)
    && file.split('/').every(part => part && !part.startsWith('.') && !/[. ]$/.test(part));
}
function localTarget(file) {
  return validNotePath(file) ? file.split('/').map(encodeURIComponent).join('/').replace(/\(/g, '%28').replace(/\)/g, '%29') : null;
}

export function generatedIndex(text) {
  return /^# [^\r\n]+ · [^\r\n]+\r?\n/.test(text)
    && /^(?:历史目录|合集目录|单篇保存记录)共 \*\*\d+ 条\*\*，已保存文字 \*\*\d+ 条\*\*，未保存 \*\*\d+ 条\*\*/m.test(text);
}

export function archiveIndex(job) {
  const articles = job.articles;
  const results = resultMap(job);
  const { saved, unavailable: privateCount, pending, failed, images, imageNotes } = catalogStats(articles, results);
  let oldest, newest;
  for (const { publishedAt: date } of articles) {
    if (!date) continue;
    if (!oldest || oldest > date) oldest = date;
    if (!newest || newest < date) newest = date;
  }
  const escape = value => value.replace(/[\[\]\\\r\n]/g, ' ');
  const album = job.scope?.type === 'album' ? job.scope : null;
  const single = job.scope?.type === 'single';
  return [
    `# ${escape(job.account.nickname || job.account.biz)} · ${album ? escape(album.title) : single ? '单篇归档' : '公众号归档'}`, '',
    ...(album ? [`[打开原合集](${album.url})`, '', '以下仅包含本合集的文章，保留合集中的排列顺序。', ''] : []),
    ...(!single ? [job.lastIncrement
      ? `最近一次增量检查发现 ${job.lastIncrement.ids.length} 篇新文章。保留之前的历史目录，较早的变动请用完整刷新核对。`
      : job.endpointExhausted
      ? '目录状态：接口已遍历至末页；不代表包含公众号曾发布的全部文章。'
      : job.directoryStatus === 'FETCHING'
        ? '> 正在拉取目录：以下为已取得的部分条目，目录尚未完整，可在面板中勾选。'
        : '> 部分目录：拉取已停止或中断，尚未完整。以下文章仍可勾选保存；保存正文不会补全目录。', ''] : []),
    `${single ? '单篇保存记录' : album ? '合集目录' : '历史目录'}共 **${articles.length} 条**，已保存文字 **${saved} 条**，未保存 **${pending} 条**，作者隐私限制 **${privateCount} 条**，其他待补齐 **${failed} 条**。`, '',
    ...(job.pendingNewIds?.length ? [`累计待保存的新增文章 **${job.pendingNewIds.length} 篇**。`, ''] : []),
    `记录的本地图片 **${images} 张**，待补图笔记 **${imageNotes} 篇**。`, '',
    single ? '这里只记录使用者逐篇提交的文章，不代表公众号完整历史目录。' : '正文按使用者勾选保存；未保存的目录条目仅保留原文入口，不代表下载失败。', '',
    `发布时间范围（北京时间）：${localDate(oldest)} 至 ${localDate(newest)}。`, '',
    single ? '文章删除、作者限制或验证要求可能导致保存失败；可重新粘贴链接重试。音视频保留原文入口，不下载本体或转写。' : `范围为微信${album ? '合集' : '历史'}接口当前可枚举的内容，不保证包含已删除、无权访问或未列入目录的文章。音视频保留原文入口；音频帖保存页面文字介绍，不含音频本体或转写。`, '',
    ...articles.map(article => {
      const item = results.get(article.id);
      const available = item && ['saved', 'existing'].includes(item.status);
      const file = available && (item.file || noteName(article));
      const target = localTarget(file) || article.url;
      const notes = [];
      if (item?.readError) notes.push('笔记无法读取');
      else if (item?.code === 'FILE_CONFLICT') notes.push('笔记来源冲突，请手动核对');
      else if (item?.code === 'ARTICLE_PRIVATE') notes.push('作者隐私设置限制，仅保留原文入口');
      else if (item?.status === 'missing') notes.push('本地笔记缺失，可在归档面板勾选');
      else if (!item) notes.push('未保存，可在归档面板勾选');
      else if (!available) notes.push('正文待补齐');
      else if (item.warnings?.includes('AUDIO_ORIGINAL_ONLY')) notes.push('音频介绍，收听请打开原文');
      if (available && item.duplicateFiles?.length) {
        const links = item.duplicateFiles.flatMap(name => {
          const href = localTarget(name);
          return href ? [`[${escape(name)}](${href})`] : [];
        });
        notes.push(`重复笔记（${item.duplicateFiles.length + 1} 份） ${links.join('、')}`.trimEnd());
      }
      if (item?.emptyBody) notes.push('疑似空正文，请核对');
      if (item?.suspiciousImages?.length) notes.push('图片异常，请核对');
      if (needsImages(item)) notes.push(item.missingImages?.length ? `待补图，缺少 ${item.missingImages.length} 个附件` : '待补图');
      return [`- ${localDate(article.publishedAt)} [${escape(article.title)}](${target})`, ...notes].join(' — ');
    }), '',
  ].join('\n');
}
