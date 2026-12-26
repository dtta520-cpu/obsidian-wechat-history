// These are warnings for a human to inspect. A short note or an image-only
// post can be legitimate; the check never deletes or regenerates content.
export function emptyBody(text) {
  return !text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/^\s*# [^\n]*(?:\n|$)/, '')
    .replace(/<!-- wechat-history-archive:pending-images [a-f0-9]{64} -->/g, '')
    .replace(/\n?---\s*\[查看微信原文\]\([^\r\n]+\)\s*$/, '')
    .replace(/[\s\u200b\ufeff]/g, '');
}

export function imageHeaderMatches(name, input) {
  const bytes = new Uint8Array(input);
  const starts = (...prefix) => prefix.every((byte, i) => bytes[i] === byte);
  const ascii = (start, length) => String.fromCharCode(...bytes.subarray(start, start + length));
  switch (name.split('.').at(-1).toLowerCase()) {
    case 'jpg': return starts(0xff, 0xd8, 0xff);
    case 'png': return starts(137, 80, 78, 71, 13, 10, 26, 10);
    case 'gif': return /^GIF8[79]a$/.test(ascii(0, 6));
    case 'webp': return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
    case 'avif': return ascii(4, 4) === 'ftyp' && /avi[fs]/.test(ascii(8, 56));
    default: return false;
  }
}
