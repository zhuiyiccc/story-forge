import type {
  BiblePayload,
  ChapterDetail,
  CharacterItem,
  HealthInfo,
  JobSnapshot,
  LintReport,
  MemoryPayload,
  ModelRouteItem,
  NovelListItem,
  NovelOverview,
  ProviderConfigItem,
  ProviderPreset,
  StreamBufferedEvent,
} from "./types";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error ?? `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => requestJson<HealthInfo>("/api/health"),

  providerPresets: () => requestJson<{ presets: ProviderPreset[] }>("/api/providers/presets"),

  listNovels: () => requestJson<{ novels: NovelListItem[] }>("/api/novels"),

  createNovel: (payload: {
    slug: string;
    title: string;
    genre: string;
    premise: string;
    targetTotalChapters: number;
    chaptersPerVolume: number;
    volumeClosingWindow: number;
    openEnding: boolean;
    pov: "third_limited" | "first_person";
    maxBudgetUsd: number;
  }) =>
    requestJson<{ job: JobSnapshot; slug: string }>("/api/novels", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getNovel: (slug: string) => requestJson<NovelOverview>(`/api/novels/${slug}`),

  getChapter: (slug: string, num: number) =>
    requestJson<ChapterDetail>(`/api/novels/${slug}/chapters/${num}`),

  saveChapter: (slug: string, num: number, payload: { title?: string; body: string }) =>
    requestJson<{ ok: boolean; lintReport: LintReport }>(`/api/novels/${slug}/chapters/${num}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  getBible: (slug: string) => requestJson<BiblePayload>(`/api/novels/${slug}/bible`),

  saveBible: (
    slug: string,
    payload: { worldMarkdown?: string; styleGuideMarkdown?: string; configYaml?: string },
  ) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/bible`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  saveModels: (
    slug: string,
    payload: {
      providers: Record<string, ProviderConfigItem>;
      models: Record<string, ModelRouteItem>;
    },
  ) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/models`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  getMemory: (slug: string) => requestJson<MemoryPayload>(`/api/novels/${slug}/memory`),

  saveCharacters: (slug: string, characters: CharacterItem[]) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/characters`, {
      method: "PUT",
      body: JSON.stringify({ characters }),
    }),

  startRun: (
    slug: string,
    payload: { chapters: number; resume: boolean; maxBudgetUsd?: number },
  ) =>
    requestJson<{ job: JobSnapshot }>(`/api/novels/${slug}/run`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  stopRun: (slug: string) =>
    requestJson<{ ok: boolean; message: string }>(`/api/novels/${slug}/stop`, {
      method: "POST",
    }),

  rollback: (slug: string, targetChapter: number) =>
    requestJson<{ ok: boolean; rolledBackTo: number }>(`/api/novels/${slug}/rollback`, {
      method: "POST",
      body: JSON.stringify({ targetChapter }),
    }),

  search: (slug: string, q: string) =>
    requestJson<{
      hits: Array<{ chapterNumber: number; title: string; excerpt: string; score: number }>;
    }>(`/api/novels/${slug}/search?q=${encodeURIComponent(q)}`),

  exportUrl: (slug: string, format: "txt" | "md" | "epub") =>
    `/api/novels/${slug}/export?format=${format}`,

  openStream: (
    slug: string,
    handlers: {
      onSnapshot?: (job: JobSnapshot | null) => void;
      onEvent?: (item: StreamBufferedEvent) => void;
      onError?: () => void;
    },
  ): (() => void) => {
    const es = new EventSource(`/api/novels/${slug}/stream`);
    es.addEventListener("snapshot", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as { job: JobSnapshot | null };
        handlers.onSnapshot?.(parsed.job);
      } catch {
        // ignore
      }
    });
    es.addEventListener("engine", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as StreamBufferedEvent;
        handlers.onEvent?.(parsed);
      } catch {
        // ignore
      }
    });
    es.onerror = () => {
      handlers.onError?.();
    };
    return () => es.close();
  },
};
