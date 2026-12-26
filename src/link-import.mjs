import { articleIdentity, publicArticleUrl, ProbeError } from './core.mjs';

export const IMPORT_BYTES = 32 * 1024 * 1024;

// Capture a public article URL only. Never copy an unrecognised query field,
// the surrounding text, or a credential into settings, the queue or logs.
export function importLink(input) {
  const clean = new URL(publicArticleUrl(input));
  if (clean.pathname === '/s') {
    const params = clean.searchParams;
    if (!/^[A-Za-z0-9+/=]{4,128}$/.test(params.get('__biz') || '')
      || !/^\d{1,20}$/.test(params.get('mid') || '')
      || (params.has('idx') && !/^[1-9]\d{0,2}$/.test(params.get('idx')))) {
      throw new ProbeError('INVALID_URL', '链接缺少有效的文章标识。');
    }
  } else {
    if (!/^\/s\/[A-Za-z0-9_-]{1,256}$/.test(clean.pathname)) throw new ProbeError('INVALID_URL', '短链接格式异常。');
    clean.search = '';
  }
  const url = clean.href;
  return { url, id: articleIdentity(url), short: clean.pathname !== '/s' };
}

export async function parseLinks(input, checkStop = () => {}) {
  if (Buffer.byteLength(input) > IMPORT_BYTES) throw new ProbeError('FILE_TOO_LARGE', '文件过大，请分成 32 MiB 以内的文本。');
  const rows = [], seen = new Set();
  let invalid = 0, duplicates = 0;
  const pattern = /(?<![a-z0-9@/.=])https?:\/\/mp\.weixin\.qq\.com\/[^\s<>"'`\\\[\]()，。！？、：；“”‘’（）【】《》]+/gi;
  let count = 0, last = Date.now();
  // Also accept adjacent links in pasted lists. Leave HTML entities such as
  // "&amp;" intact, and do not split URL-valued query parameters.
  const separated = input.replace(/[,;|](?=https?:\/\/mp\.weixin\.qq\.com\/)/gi, ' ');
  for (const match of separated.matchAll(pattern)) {
    if (++count % 512 === 0) {
      // Yield by elapsed time so a large paste stays cancellable without
      // paying the browser's timer delay for every 512 fast matches.
      if (Date.now() - last >= 12) {
        await new Promise(resolve => setTimeout(resolve, 0));
        last = Date.now();
      }
      checkStop();
    }
    let row;
    try { row = importLink(match[0].replace(/[.,;!]+$/, '')); }
    catch { invalid++; continue; }
    if (seen.has(row.id)) { duplicates++; continue; }
    seen.add(row.id); rows.push(row);
  }
  return { rows, invalid, duplicates };
}
