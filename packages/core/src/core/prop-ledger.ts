import type { PropReport, PropState } from "../schemas/index.js";

/** Countable props as data: the Archivist reports what the prose says, code does the arithmetic. */
export function reconcileProps(
  previous: readonly PropState[],
  reports: readonly PropReport[],
  chapterNumber: number,
): { props: PropState[]; warnings: string[] } {
  const props = new Map(previous.map((p) => [p.item, p]));
  const warnings: string[] = [];
  const total = (p: Pick<PropState, "holdings">) => p.holdings.reduce((sum, h) => sum + h.count, 0);

  for (const report of reports) {
    const known = props.get(report.item);
    const actual = total(report);
    if (known) {
      const before = total(known);
      const expected = before + report.gained - report.lost;
      if (actual !== expected) {
        warnings.push(
          `第 ${chapterNumber} 章道具数量对不上：「${report.item}」上章末共 ${before}${known.unit}，本章新增 ${report.gained}、消耗 ${report.lost}，应剩 ${expected}${known.unit}，正文却是 ${actual}${known.unit}。已按正文记录，请核对正文`,
        );
      }
    }
    const holdings = report.holdings.filter((h) => h.count > 0);
    if (holdings.length === 0) props.delete(report.item);
    else {
      props.set(report.item, {
        item: report.item,
        unit: known?.unit ?? report.unit,
        holdings,
        updatedAtChapter: chapterNumber,
      });
    }
  }
  return { props: [...props.values()], warnings };
}

/**
 * Two records of one object must not disagree: once every piece of it is held by someone named,
 * it leaves the pockets of everybody else. A place that names nobody proves nothing.
 */
export function dropPassedOnProps(
  characters: ReadonlyArray<{ name: string; aliases: readonly string[]; inventory: string[] }>,
  props: readonly PropState[],
): void {
  const holds = (c: { name: string; aliases: readonly string[] }, place: string) =>
    [c.name, ...c.aliases].some((n) => n && place.includes(n));
  for (const { item, holdings } of props) {
    if (!holdings.every((h) => characters.some((c) => holds(c, h.place)))) continue;
    for (const c of characters) {
      if (holdings.some((h) => holds(c, h.place))) continue;
      c.inventory = c.inventory.filter((x) => !x.includes(item));
    }
  }
}

export function formatProps(props?: readonly PropState[]): string {
  return (props ?? [])
    .map((p) => `- ${p.item}：${p.holdings.map((h) => `${h.place} ${h.count}${p.unit}`).join("、")}`)
    .join("\n");
}
