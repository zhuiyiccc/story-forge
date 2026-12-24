import type {
  NumericResourceEntry,
  VolumeWorldProgression,
  WorldFaction,
  WorldLedger,
  WorldRegion,
} from "../schemas/index.js";
import { formatResourceSnapshotLine } from "./numeric-ledger.js";

export function createEmptyWorldLedger(): WorldLedger {
  return {
    currentStage: "",
    protagonistTier: "",
    powerLadderSummary: "",
    factions: [],
    regions: [],
    resources: [],
    readerPromises: [],
    updatedAtVolume: 0,
  };
}

export function mergeWorldLedgerUpdate(
  current: WorldLedger | null | undefined,
  update: VolumeWorldProgression | undefined,
  volumeNumber: number,
): WorldLedger {
  const base: WorldLedger = current
    ? {
        ...current,
        factions: current.factions.map((f) => ({ ...f })),
        regions: current.regions.map((r) => ({ ...r })),
        resources: (current.resources ?? []).map((r) => ({
          ...r,
          aliases: [...(r.aliases ?? [])],
        })),
        readerPromises: (current.readerPromises ?? []).map((p) => ({ ...p })),
      }
    : createEmptyWorldLedger();

  if (!update) return base;

  if (update.currentStage?.trim()) {
    base.currentStage = update.currentStage.trim();
  }
  if (update.protagonistTier?.trim()) {
    base.protagonistTier = update.protagonistTier.trim();
  }
  if (update.powerLadderSummary?.trim()) {
    base.powerLadderSummary = update.powerLadderSummary.trim();
  }

  if (update.factionsUpsert && update.factionsUpsert.length > 0) {
    for (const incoming of update.factionsUpsert) {
      const idx = base.factions.findIndex(
        (f) => f.id === incoming.id || f.name.trim() === incoming.name.trim(),
      );
      const nextFaction: WorldFaction = {
        ...incoming,
        lastUpdatedVolume: volumeNumber,
      };
      if (idx >= 0) {
        const prev = base.factions[idx]!;
        base.factions[idx] = {
          ...prev,
          ...nextFaction,
          territory: nextFaction.territory || prev.territory,
          powerLevel: nextFaction.powerLevel || prev.powerLevel,
          notes: nextFaction.notes || prev.notes,
        };
      } else {
        base.factions.push(nextFaction);
      }
    }
  }

  if (update.regionsUpsert && update.regionsUpsert.length > 0) {
    for (const incoming of update.regionsUpsert) {
      const idx = base.regions.findIndex(
        (r) => r.id === incoming.id || r.name.trim() === incoming.name.trim(),
      );
      const nextRegion: WorldRegion = { ...incoming };
      if (idx >= 0) {
        const prev = base.regions[idx]!;
        base.regions[idx] = {
          ...prev,
          ...nextRegion,
          controller: nextRegion.controller || prev.controller,
          notes: nextRegion.notes || prev.notes,
        };
      } else {
        base.regions.push(nextRegion);
      }
    }
  }

  if (update.resourcesUpsert && update.resourcesUpsert.length > 0) {
    const resList = base.resources ?? [];
    for (const incoming of update.resourcesUpsert) {
      const idx = resList.findIndex(
        (r) =>
          r.key === incoming.key ||
          (r.label.trim() === incoming.label.trim() &&
            (r.owner?.trim() ?? "") === (incoming.owner?.trim() ?? "")),
      );
      const nextRes: NumericResourceEntry = {
        ...incoming,
        aliases: [...(incoming.aliases ?? [])],
      };
      if (idx >= 0) {
        resList[idx] = nextRes;
      } else {
        resList.push(nextRes);
      }
    }
    base.resources = resList;
  }

  // Keep active & recently updated factions/regions prioritized and bounded for ultra-long serials
  if (base.factions.length > 36) {
    base.factions.sort((a, b) => {
      const aFallen = a.stance === "fallen" ? 1 : 0;
      const bFallen = b.stance === "fallen" ? 1 : 0;
      if (aFallen !== bFallen) return aFallen - bFallen;
      return b.lastUpdatedVolume - a.lastUpdatedVolume;
    });
    base.factions = base.factions.slice(0, 36);
  }
  if (base.regions.length > 24) {
    base.regions = base.regions.slice(-24);
  }

  base.updatedAtVolume = Math.max(base.updatedAtVolume, volumeNumber);
  return base;
}

export interface FormatWorldLedgerOptions {
  /** Whether to include `resources` lines (default true for backward compatibility; set false when NumericLedger block is rendered separately). */
  includeResources?: boolean;
  maxFactions?: number;
  maxRegions?: number;
  maxResources?: number;
  /** Character/faction names active in the current chapter to prioritize matching resources & factions. */
  focusNames?: string[];
}

export function formatWorldLedgerForPrompt(
  ledger?: WorldLedger | null,
  options?: FormatWorldLedgerOptions,
): string {
  if (!ledger) return "";
  const includeResources = options?.includeResources ?? true;
  const maxFactions = options?.maxFactions ?? 14;
  const maxRegions = options?.maxRegions ?? 10;
  const maxResources = options?.maxResources ?? 12;
  const focusLower = (options?.focusNames ?? [])
    .map((n) => n.trim().toLowerCase())
    .filter((n) => n.length >= 2);
  const matchesFocus = (text: string): boolean => {
    if (focusLower.length === 0 || !text) return false;
    const lower = text.toLowerCase();
    return focusLower.some((f) => lower.includes(f));
  };

  const lines: string[] = [];
  if (ledger.currentStage) {
    lines.push(`当前主舞台/阶段：${ledger.currentStage}`);
  }
  if (ledger.protagonistTier) {
    lines.push(`主角当前阶位/实力与资源：${ledger.protagonistTier}`);
  }
  if (ledger.powerLadderSummary) {
    lines.push(`力量/地位阶梯参考：${ledger.powerLadderSummary}`);
  }

  if (ledger.factions.length > 0) {
    const activeFactions = [...ledger.factions]
      .sort((a, b) => {
        const aFocus = matchesFocus(`${a.name} ${a.territory} ${a.notes ?? ""}`) ? 1 : 0;
        const bFocus = matchesFocus(`${b.name} ${b.territory} ${b.notes ?? ""}`) ? 1 : 0;
        if (aFocus !== bFocus) return bFocus - aFocus;
        const aFallen = a.stance === "fallen" ? 1 : 0;
        const bFallen = b.stance === "fallen" ? 1 : 0;
        if (aFallen !== bFallen) return aFallen - bFallen;
        return b.lastUpdatedVolume - a.lastUpdatedVolume;
      })
      .slice(0, maxFactions);
    lines.push("核心势力格局：");
    for (const f of activeFactions) {
      const meta = [f.stance, f.territory, f.powerLevel].filter(Boolean).join(" / ");
      lines.push(`- ${f.name} [${meta}]${f.notes ? `：${f.notes}` : ""}`);
    }
  }

  if (ledger.regions.length > 0) {
    const selectedRegions =
      ledger.regions.length <= maxRegions
        ? ledger.regions
        : [...ledger.regions]
            .sort((a, b) => {
              const aFocus = matchesFocus(`${a.name} ${a.controller ?? ""} ${a.notes ?? ""}`) ? 1 : 0;
              const bFocus = matchesFocus(`${b.name} ${b.controller ?? ""} ${b.notes ?? ""}`) ? 1 : 0;
              return bFocus - aFocus;
            })
            .slice(0, maxRegions);
    lines.push("关键地域/版图状态：");
    for (const r of selectedRegions) {
      const meta = [r.controller ? `控制方:${r.controller}` : "", r.status]
        .filter(Boolean)
        .join(" / ");
      lines.push(`- ${r.name}${meta ? ` [${meta}]` : ""}${r.notes ? `：${r.notes}` : ""}`);
    }
  }

  if (includeResources && ledger.resources && ledger.resources.length > 0) {
    const selectedResources =
      ledger.resources.length <= maxResources
        ? ledger.resources
        : [...ledger.resources]
            .sort((a, b) => {
              const aFocus = matchesFocus(`${a.owner ?? ""} ${a.label}`) ? 1 : 0;
              const bFocus = matchesFocus(`${b.owner ?? ""} ${b.label}`) ? 1 : 0;
              if (aFocus !== bFocus) return bFocus - aFocus;
              return (b.lastUpdatedChapter ?? 0) - (a.lastUpdatedChapter ?? 0);
            })
            .slice(0, maxResources);
    lines.push("当前已确立的关键资源状态（仅当剧情自然涉及时保持一致）：");
    for (const res of selectedResources) {
      lines.push(`- ${formatResourceSnapshotLine(res)}`);
    }
  }

  return lines.join("\n");
}
