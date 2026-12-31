import type { ZodType } from "zod";
import { z } from "zod";

/**
 * Left to itself the model opens nearly every book on a debt. Asking it not to in the prompt was
 * not enough, so the setup checks look at what it actually wrote.
 */
const MONEY_TERMS =
  /(?<![血情])债|账(?![号户])|算盘|欠(?![揍妥缺佳])|(?:茶|饭|工|房|药|利|本|份子|保护|赎)[钱费]|利息|房租|租金|铜板|铜钱|银子|碎银|[一二三四五六七八九十百千两几半\d]+(?:文(?![字章人书])|两(?=[银碎])|贯|块钱|枚铜)|还钱|挣钱|赚钱|凑钱|抽成/g;

/** The author asked for a story about money, so none of the checks apply. */
const MONEY_THEME = /(?<![血情])债|账(?![号户])|欠|钱|财|商[战贾人业路会队行]|经商|生意|掌柜|经营|当铺|开店|银行|贷/;

export const findMoneyTerms = (text: string): string[] => text.match(MONEY_TERMS) ?? [];

export const isMoneyStory = (...authorTexts: Array<string | null | undefined>): boolean =>
  authorTexts.some((t) => !!t && MONEY_THEME.test(t));

/**
 * Sends the output back with the reasons once. A second miss is accepted: these are matters of
 * taste, and must never cost the author a finished book setup.
 */
export function rejectOnce<T>(schema: ZodType<T>, findIssues: (data: T) => string[]): ZodType<T> {
  let used = false;
  return schema.superRefine((data, ctx) => {
    if (used) return;
    const issues = findIssues(data);
    if (issues.length === 0) return;
    used = true;
    for (const message of issues) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  });
}
