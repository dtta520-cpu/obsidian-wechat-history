import { enumerateHistory, fingerprint, ProbeError } from './core.mjs';

// Offsets describe a live feed, not immutable pages. Confirm both the head and
// the seam using the recorded article order before exposing a single new row.
// Rechecking pages is part of this manual action's budget.
export async function verifiedHistory({ firstPage, fetchPage, onPage, maxPages, resume }) {
  if (!resume) return enumerateHistory({ firstPage, fetchPage, onPage, maxPages });
  const changed = () => new ProbeError('HISTORY_CHANGED',
    '历史目录首页或续读边界已变化，无法确认分页连续。已保留原目录和勾选，请点击“从头刷新”重新核对。');
  const prior = resume.pages;
  const last = prior.at(-1);
  if (!prior.length || prior[0].offset !== 0 || !Number.isSafeInteger(last.offset)
    || last.offset < 0 || !Number.isSafeInteger(resume.nextOffset) || resume.nextOffset <= last.offset
    || last.nextOffset !== resume.nextOffset) throw changed();
  const matches = (record, page) => record.offset === page.offset && record.nextOffset === page.nextOffset
    && record.messageCount === page.messageCount && record.canContinue === page.canContinue
    && record.unresolved === page.unresolved && page.articles.length > 0
    && record.signature === fingerprint(page.articles.map(a => a.id).join('\n'));
  if (!matches(prior[0], firstPage)) throw changed();
  const checked = prior.length === 1 ? 1 : 2;
  if (maxPages <= checked) throw new ProbeError('PAGE_LIMIT', '本批没有剩余目录页额度。');
  if (checked === 2 && !matches(last, await fetchPage(last.offset))) throw changed();
  return enumerateHistory({ firstPage: await fetchPage(resume.nextOffset), fetchPage, onPage,
    maxPages: maxPages - checked, initialArticles: resume.articles, initialPages: prior });
}
