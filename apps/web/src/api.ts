import type {
  DeletedChapters,
  BiblePayload,
  CanonicalFactItem,
  ChapterBeatsData,
  ChapterDetail,
  ChapterDiagnosticsResponse,
  ChapterDiffRecord,
  ChapterIllustrationInfo,
  ChapterListItem,
  CharacterItem,
  ChatCheckpoint,
  ChatContextRef,
  ChatMode,
  ChatModelOption,
  ChatProposal,
  ChatSession,
  ChatSessionSummary,
  ChatStreamEvent,
  ConsistencyCheckReportData,
  ContextPinConfigData,
  DraftRefineChatMessageInput,
  DraftRefineChatResponse,
  DraftWorkflow,
  PendingPickData,
  PickAnswerData,
  ContextPreviewPayload,
  ContinueWritingMode,
  ContinueWritingResponse,
  DefaultModelProfile,
  CraftStrategyConfigData,
  DirectorNoteItem,
  FolderConflictPolicy,
  FolderScanResult,
  ForeshadowingItem,
  GlobalImageSettingsPayload,
  GlobalProvidersPayload,
  GlobalTtsSettingsPayload,
  HealthInfo,
  ImageSettingsData,
  ImportedNovelResult,
  InlineRewriteAction,
  InlineRewriteResponse,
  ItemCustodyEntryItem,
  JobSnapshot,
  LibrarySettingsInfo,
  LintReport,
  MemoryPayload,
  ModelRouteItem,
  NarrativeMode,
  NetworkQrInfo,
  NovelEvalReportData,
  NovelListItem,
  NovelOverview,
  ProviderConfigItem,
  ProviderPreset,
  ProviderTestResult,
  ReadingProgress,
  SearchHitItem,
  SerialMode,
  StoryProposalItem,
  StreamBufferedEvent,
  StyleReferenceProfileData,
  TtsProtocol,
  TtsSettingsData,
  UpdateCheckResult,
  VoiceCastConfigData,
  VoiceCastPayload,
  WorldLedgerData,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly requiresPairing: boolean;
  readonly lanDisabled: boolean;

  constructor(
    message: string,
    status: number,
    flags?: { requiresPairing?: boolean; lanDisabled?: boolean },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.requiresPairing = Boolean(flags?.requiresPairing);
    this.lanDisabled = Boolean(flags?.lanDisabled);
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const mergedHeaders: Record<string, string> = {
    ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  if (init?.headers) {
    const extra = new Headers(init.headers);
    extra.forEach((v, k) => {
      mergedHeaders[k] = v;
    });
  }
  const res = await fetch(url, {
    ...init,
    headers: mergedHeaders,
  });
  const rawText = await res.text();
  let parsed: unknown = null;
  let jsonValid = false;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText);
      jsonValid = true;
    } catch {
      jsonValid = false;
    }
  }
  if (!res.ok) {
    const errObj = (jsonValid && parsed && typeof parsed === "object" ? parsed : {}) as {
      error?: string;
      requiresPairing?: boolean;
      lanDisabled?: boolean;
    };
    const fallbackSnippet = !jsonValid && rawText.trim() ? `：${rawText.trim().slice(0, 120)}` : "";
    throw new ApiError(
      errObj.error ?? `请求失败 (${res.status})${fallbackSnippet}`,
      res.status,
      {
        requiresPairing: errObj.requiresPairing,
        lanDisabled: errObj.lanDisabled,
      },
    );
  }
  if (!jsonValid) {
    throw new ApiError("服务端返回了非 JSON 响应，请检查本地服务或网络连接。", res.status);
  }
  return parsed as T;
}

export const api = {
  health: () => requestJson<HealthInfo>("/api/health"),

  checkUpdate: (force = false) =>
    requestJson<UpdateCheckResult>(`/api/update/check${force ? "?force=1" : ""}`),

  fetchWebVersion: async (): Promise<{
    version: string;
    buildId: string;
    builtAt: string;
  } | null> => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return null;
      return (await res.json()) as { version: string; buildId: string; builtAt: string };
    } catch {
      return null;
    }
  },

  providerPresets: () =>
    requestJson<{
      presets: ProviderPreset[];
      defaults?: DefaultModelProfile;
      envFilePath?: string;
    }>("/api/providers/presets"),

  getGlobalProviders: () => requestJson<GlobalProvidersPayload>("/api/settings/providers"),

  saveGlobalProvider: (
    id: string,
    payload: {
      label: string;
      baseURL: string;
      apiKeyEnv: string;
      suggestedModels: string[];
      isLocal?: boolean;
      apiKey?: string;
      clearKey?: boolean;
    },
  ) =>
    requestJson<{ ok: boolean; provider: ProviderPreset } & GlobalProvidersPayload>(
      `/api/settings/providers/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),

  deleteGlobalProvider: (id: string) =>
    requestJson<{ ok: boolean } & GlobalProvidersPayload>(
      `/api/settings/providers/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),

  saveGlobalDefaults: (payload: DefaultModelProfile) =>
    requestJson<{ ok: boolean; defaults: DefaultModelProfile }>("/api/settings/defaults", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  testProviderConnection: (payload: {
    providerId?: string;
    baseURL?: string;
    apiKey?: string;
    apiKeyEnv?: string;
    model: string;
  }) =>
    requestJson<ProviderTestResult>("/api/settings/providers/test", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getImageSettings: () => requestJson<GlobalImageSettingsPayload>("/api/settings/image"),

  saveImageSettings: (
    payload: Partial<ImageSettingsData> & { apiKey?: string; clearKey?: boolean },
  ) =>
    requestJson<{ ok: boolean } & GlobalImageSettingsPayload>("/api/settings/image", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  getTtsSettings: () => requestJson<GlobalTtsSettingsPayload>("/api/settings/tts"),

  saveTtsSettings: (
    payload: Partial<TtsSettingsData> & { apiKey?: string; clearKey?: boolean },
  ) =>
    requestJson<{ ok: boolean } & GlobalTtsSettingsPayload>("/api/settings/tts", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  synthesizeSpeech: async (
    payload: {
      text: string;
      voice?: string;
      speed?: number;
      protocol?: TtsProtocol;
      baseURL?: string;
      apiKeyEnv?: string;
      apiKey?: string;
      model?: string;
      instructions?: string;
    },
    signal?: AbortSignal,
  ): Promise<Blob> => {
    const res = await fetch("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `语音合成失败 (${res.status})`);
    }
    return res.blob();
  },

  getLibrarySettings: () => requestJson<LibrarySettingsInfo>("/api/settings/library"),

  saveLibrarySettings: (payload: { dir?: string; resetToDefault?: boolean }) =>
    requestJson<{ ok: boolean } & LibrarySettingsInfo>("/api/settings/library", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  scanImportFolder: (folderPath: string) =>
    requestJson<FolderScanResult>("/api/novels/import/folder/scan", {
      method: "POST",
      body: JSON.stringify({ folderPath }),
    }),

  importLocalFolder: (payload: {
    folderPath: string;
    selectedSlugs?: string[];
    conflictPolicy?: FolderConflictPolicy;
    looseTitle?: string;
    looseSlug?: string;
    looseGenre?: string;
    loosePremise?: string;
    targetTotalChapters?: number;
    chaptersPerVolume?: number;
    pov?: "third_limited" | "first_person";
    maxBudgetUsd?: number;
  }) =>
    requestJson<{ ok: boolean; kind: FolderScanResult["kind"]; imported: ImportedNovelResult[] }>(
      "/api/novels/import/folder",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  importUploadedFolderFiles: (payload: {
    files: Array<{ relativePath: string; contentBase64: string }>;
    conflictPolicy?: FolderConflictPolicy;
    looseTitle?: string;
    looseSlug?: string;
    looseGenre?: string;
    loosePremise?: string;
    targetTotalChapters?: number;
    chaptersPerVolume?: number;
    pov?: "third_limited" | "first_person";
    maxBudgetUsd?: number;
  }) =>
    requestJson<{ ok: boolean; kind: FolderScanResult["kind"]; imported: ImportedNovelResult[] }>(
      "/api/novels/import/folder-files",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  getNetworkInfo: (url?: string) =>
    requestJson<NetworkQrInfo>(
      `/api/network/info${url ? `?url=${encodeURIComponent(url)}` : ""}`,
    ),

  setLanSharing: (payload: { enabled: boolean; rotateCode?: boolean; url?: string }) =>
    requestJson<NetworkQrInfo>("/api/network/lan", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  getAuthStatus: () =>
    requestJson<{ authenticated: boolean; isLoopback: boolean; lanEnabled: boolean }>(
      "/api/auth/status",
    ),

  pairLanDevice: (payload: { token?: string; code?: string }) =>
    requestJson<{ ok: boolean; authenticated: boolean }>("/api/auth/pair", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  previewImportDraft: (rawText: string) =>
    requestJson<{
      count: number;
      totalWords: number;
      chapters: Array<{ index: number; title: string; wordCount: number; excerpt: string }>;
    }>("/api/novels/import/preview", {
      method: "POST",
      body: JSON.stringify({ rawText }),
    }),

  importDraftNovel: (payload: {
    slug: string;
    title: string;
    genre: string;
    premise: string;
    rawText: string;
    targetTotalChapters: number;
    chaptersPerVolume: number;
    pov: "third_limited" | "first_person";
    maxBudgetUsd: number;
    fastProvider?: string;
    fastModel?: string;
    fastThinking?: boolean;
    writerProvider?: string;
    writerModel?: string;
    writerThinking?: boolean;
    proProvider?: string;
    proModel?: string;
    proThinking?: boolean;
  }) =>
    requestJson<{ ok: boolean; slug: string; importedChapters: number; totalWords: number }>(
      "/api/novels/import",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  renameNovel: (slug: string, title: string) =>
    requestJson<{ ok: boolean; slug: string; title: string }>(`/api/novels/${slug}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),

  deleteNovel: (slug: string) =>
    requestJson<{ ok: boolean; deleted: string }>(`/api/novels/${slug}`, {
      method: "DELETE",
    }),

  getReadingProgress: (slug: string) =>
    requestJson<{ readingProgress: ReadingProgress | null }>(
      `/api/novels/${encodeURIComponent(slug)}/reading-progress`,
    ),

  saveReadingProgress: (
    slug: string,
    payload: {
      chapterNumber: number;
      chapterTitle?: string;
      scrollPercent: number;
      paragraphIndex: number;
      audioParagraphIndex?: number;
      maxChapterRead?: number;
    },
    options?: { keepalive?: boolean },
  ) =>
    fetch(`/api/novels/${encodeURIComponent(slug)}/reading-progress`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: options?.keepalive,
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error ?? `保存阅读进度失败 (${res.status})`);
      }
      return data as { ok: boolean; readingProgress: ReadingProgress };
    }),

  backupUrl: (slug: string) => `/api/novels/${slug}/backup`,

  getChapterDiff: (slug: string, num: number) =>
    requestJson<{ diff: ChapterDiffRecord | null }>(`/api/novels/${slug}/chapters/${num}/diff`),

  searchNovel: (slug: string, q: string, limit = 20) =>
    requestJson<{ hits: SearchHitItem[] }>(
      `/api/novels/${slug}/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    ),

  getNovelMedia: (slug: string) =>
    requestJson<{
      media: { cover?: { file: string; prompt?: string; model?: string; createdAt: string }; chapterImages: Record<string, unknown> };
      suggestedCoverPrompt: string;
      imageReady: boolean;
      imageModel: string;
    }>(`/api/novels/${slug}/media`),

  setNovelCover: (
    slug: string,
    payload: { mode: "ai" | "upload"; prompt?: string; size?: string; dataUrl?: string },
  ) =>
    requestJson<{ ok: boolean; coverUrl: string }>(`/api/novels/${slug}/media/cover`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteNovelCover: (slug: string) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/media/cover`, { method: "DELETE" }),

  setChapterIllustration: (
    slug: string,
    num: number,
    payload: {
      mode: "ai" | "upload";
      prompt?: string;
      caption?: string;
      size?: string;
      dataUrl?: string;
    },
  ) =>
    requestJson<{ ok: boolean; illustration: ChapterIllustrationInfo }>(
      `/api/novels/${slug}/media/chapters/${num}`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  deleteChapterIllustration: (slug: string, num: number) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/media/chapters/${num}`, {
      method: "DELETE",
    }),

  listNovels: () => requestJson<{ novels: NovelListItem[] }>("/api/novels"),

  generateProposals: (payload: {
    idea: string;
    genre?: string;
    title?: string;
    targetTotalChapters?: number;
    chaptersPerVolume?: number;
    count?: number;
    refinementHint?: string;
    preferredNarrativeMode?: NarrativeMode;
    fastProvider?: string;
    fastModel?: string;
    fastThinking?: boolean;
    proProvider?: string;
    proModel?: string;
    proThinking?: boolean;
  }) =>
    requestJson<{
      proposals: StoryProposalItem[];
      usage: { estimatedCostUsd: number };
    }>("/api/novels/proposals", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  createNovel: (payload: {
    slug: string;
    title: string;
    genre: string;
    premise: string;
    targetTotalChapters: number;
    chaptersPerVolume: number;
    serialMode?: SerialMode;
    volumeClosingWindow: number;
    openEnding: boolean;
    pov: "third_limited" | "first_person";
    draftWorkflow?: DraftWorkflow;
    narrativeMode?: NarrativeMode;
    selectedProposal?: StoryProposalItem;
    fastProvider?: string;
    fastModel?: string;
    fastThinking?: boolean;
    writerProvider?: string;
    writerModel?: string;
    writerThinking?: boolean;
    proProvider?: string;
    proModel?: string;
    proThinking?: boolean;
    maxBudgetUsd: number;
  }) =>
    requestJson<{ job: JobSnapshot; slug: string }>("/api/novels", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getNovel: (slug: string) => requestJson<NovelOverview>(`/api/novels/${slug}`),

  getChapter: (slug: string, num: number) =>
    requestJson<ChapterDetail>(`/api/novels/${slug}/chapters/${num}`),

  getOfflineBundle: (
    slug: string,
    params?: { from?: number; to?: number; sinceChapter?: number; limit?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set("from", String(params.from));
    if (params?.to) qs.set("to", String(params.to));
    if (params?.sinceChapter) qs.set("sinceChapter", String(params.sinceChapter));
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{
      slug: string;
      title: string;
      totalChapters: number;
      bundledCount: number;
      hasMore: boolean;
      nextFromChapter: number | null;
      chapters: ChapterDetail[];
    }>(`/api/novels/${encodeURIComponent(slug)}/offline-bundle${suffix}`);
  },

  saveChapter: (slug: string, num: number, payload: { title?: string; body: string }) =>
    requestJson<{ ok: boolean; lintReport: LintReport }>(`/api/novels/${slug}/chapters/${num}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  createChapter: (
    slug: string,
    payload: { chapterNumber?: number; title: string; body: string },
  ) =>
    requestJson<{
      ok: boolean;
      chapterNumber: number;
      title: string;
      wordCount: number;
      lintReport: LintReport;
    }>(`/api/novels/${encodeURIComponent(slug)}/chapters`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  continueChapter: (
    slug: string,
    num: number,
    payload: {
      title?: string;
      currentBody: string;
      mode: ContinueWritingMode;
      writerIntent?: string;
    },
  ) =>
    requestJson<ContinueWritingResponse>(
      `/api/novels/${encodeURIComponent(slug)}/chapters/${num}/continue`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  ingestExistingState: (
    slug: string,
    payload?: {
      fromChapter?: number;
      toChapter?: number;
      resetLedgerBeforeIngest?: boolean;
    },
  ) =>
    requestJson<{ job: JobSnapshot }>(`/api/novels/${encodeURIComponent(slug)}/ingest-state`, {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    }),

  saveChapterSummary: (
    slug: string,
    num: number,
    payload: {
      title?: string;
      summary: string;
      keyEvents: string[];
      unresolvedThreads: string[];
      closingScenePattern?: string;
      endingState?: string;
    },
  ) =>
    requestJson<{ ok: boolean; summary: ChapterListItem }>(
      `/api/novels/${encodeURIComponent(slug)}/summaries/${num}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),

  checkChapterConsistency: (slug: string, num: number, body?: string) =>
    requestJson<{ ok: boolean; report: ConsistencyCheckReportData }>(
      `/api/novels/${encodeURIComponent(slug)}/chapters/${num}/consistency-check`,
      {
        method: "POST",
        body: JSON.stringify(body !== undefined ? { body } : {}),
      },
    ),

  inlineRewriteChapter: (
    slug: string,
    num: number,
    payload: {
      selectedText: string;
      startOffset?: number;
      endOffset?: number;
      action: InlineRewriteAction;
      instruction?: string;
      body?: string;
    },
  ) =>
    requestJson<InlineRewriteResponse>(`/api/novels/${slug}/chapters/${num}/inline-rewrite`, {
      method: "POST",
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
      models: Record<string, ModelRouteItem | null | undefined>;
    },
  ) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/models`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  saveNovelStyle: (
    slug: string,
    payload: {
      narrativeMode?: NarrativeMode;
      pov?: "third_limited" | "first_person";
      craft?: Partial<CraftStrategyConfigData>;
    },
  ) =>
    requestJson<{ ok: boolean; style: NovelOverview["config"]["style"] }>(
      `/api/novels/${slug}/style`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),

  reshapeStyleGuide: (
    slug: string,
    payload: {
      narrativeMode?: NarrativeMode;
      customHint?: string;
      saveToNovel?: boolean;
    },
  ) =>
    requestJson<{
      ok: boolean;
      targetMode: NarrativeMode;
      saved: boolean;
      styleGuideMarkdown: string;
      style: NovelOverview["config"]["style"];
      usage: { estimatedCostUsd: number };
    }>(`/api/novels/${encodeURIComponent(slug)}/style/reshape-guide`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getStyleReference: (slug: string) =>
    requestJson<{ profile: StyleReferenceProfileData }>(
      `/api/novels/${encodeURIComponent(slug)}/style-reference`,
    ),

  saveStyleReference: (slug: string, profile: StyleReferenceProfileData) =>
    requestJson<{ ok: boolean; profile: StyleReferenceProfileData }>(
      `/api/novels/${encodeURIComponent(slug)}/style-reference`,
      {
        method: "PUT",
        body: JSON.stringify({ profile }),
      },
    ),

  analyzeStyleReference: (
    slug: string,
    payload: { mode: "deterministic" | "llm"; profile?: StyleReferenceProfileData },
  ) =>
    requestJson<{ ok: boolean; profile: StyleReferenceProfileData }>(
      `/api/novels/${encodeURIComponent(slug)}/style-reference/analyze`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  getVoiceCast: (slug: string) =>
    requestJson<VoiceCastPayload>(`/api/novels/${encodeURIComponent(slug)}/voice-cast`),

  saveVoiceCast: (slug: string, voiceCast: VoiceCastConfigData) =>
    requestJson<{ ok: boolean; voiceCast: VoiceCastConfigData }>(
      `/api/novels/${encodeURIComponent(slug)}/voice-cast`,
      {
        method: "PUT",
        body: JSON.stringify({ voiceCast }),
      },
    ),

  getNovelEval: (slug: string) =>
    requestJson<{ report: NovelEvalReportData; markdown: string }>(
      `/api/novels/${encodeURIComponent(slug)}/eval`,
    ),

  extendNovel: (
    slug: string,
    payload: {
      addVolumes?: number;
      newTargetTotalChapters?: number;
      serialMode?: SerialMode;
      directionHint?: string;
      planNextSagaNow?: boolean;
    },
  ) =>
    requestJson<{
      ok: boolean;
      previousTargetTotalChapters: number;
      targetTotalChapters: number;
      serialMode: SerialMode;
      plannedVolumes: number;
      addedPlannedVolumes: number;
    }>(`/api/novels/${slug}/extend`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  saveWorldLedger: (slug: string, worldLedger: WorldLedgerData) =>
    requestJson<{ ok: boolean; worldLedger: WorldLedgerData }>(
      `/api/novels/${slug}/world-ledger`,
      {
        method: "PUT",
        body: JSON.stringify({ worldLedger }),
      },
    ),

  getMemory: (slug: string) => requestJson<MemoryPayload>(`/api/novels/${slug}/memory`),

  getBriefing: (slug: string) =>
    requestJson<{
      markdown: string;
      itemCustody: ItemCustodyEntryItem[];
      completedChapters: number;
      totalWords: number;
    }>(`/api/novels/${encodeURIComponent(slug)}/briefing`),

  saveCharacters: (slug: string, characters: CharacterItem[]) =>
    requestJson<{ ok: boolean }>(`/api/novels/${slug}/characters`, {
      method: "PUT",
      body: JSON.stringify({ characters }),
    }),

  saveForeshadowing: (slug: string, foreshadowing: ForeshadowingItem[]) =>
    requestJson<{ ok: boolean; foreshadowing: ForeshadowingItem[] }>(
      `/api/novels/${encodeURIComponent(slug)}/foreshadowing`,
      {
        method: "PUT",
        body: JSON.stringify({ foreshadowing }),
      },
    ),

  saveTimeline: (slug: string, timeline: NovelOverview["timeline"]) =>
    requestJson<{ ok: boolean; timeline: NovelOverview["timeline"] }>(
      `/api/novels/${encodeURIComponent(slug)}/timeline`,
      {
        method: "PUT",
        body: JSON.stringify({ timeline }),
      },
    ),

  getContextPin: (slug: string) =>
    requestJson<{ contextPin: ContextPinConfigData }>(
      `/api/novels/${encodeURIComponent(slug)}/context-pin`,
    ),

  saveContextPin: (slug: string, contextPin: ContextPinConfigData) =>
    requestJson<{ ok: boolean; contextPin: ContextPinConfigData }>(
      `/api/novels/${encodeURIComponent(slug)}/context-pin`,
      {
        method: "PUT",
        body: JSON.stringify({ contextPin }),
      },
    ),

  previewContext: (
    slug: string,
    payload?: {
      targetChapter?: number;
      pinConfig?: ContextPinConfigData;
      directorNote?: string;
    },
  ) =>
    requestJson<{ preview: ContextPreviewPayload }>(
      `/api/novels/${encodeURIComponent(slug)}/context-preview`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      },
    ),

  startRun: (
    slug: string,
    payload: {
      chapters: number;
      resume: boolean;
      outlineOnly?: boolean;
      autonomyMode?: "director_every_chapter" | "director_key_chapters" | "full_auto";
      directorNote?: string;
      maxBudgetUsd?: number;
    },
  ) =>
    requestJson<{ job: JobSnapshot }>(`/api/novels/${slug}/run`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getPendingPick: (slug: string) =>
    requestJson<{ pick: PendingPickData | null }>(`/api/novels/${slug}/pick`),

  answerPick: (slug: string, chapterNumber: number, answer: PickAnswerData) =>
    requestJson<{ ok: boolean; pick?: PendingPickData | null }>(`/api/novels/${slug}/pick`, {
      method: "POST",
      body: JSON.stringify({ chapterNumber, answer }),
    }),

  refineDraftChat: (
    slug: string,
    payload: {
      chapterNumber: number;
      title?: string;
      body: string;
      messages: DraftRefineChatMessageInput[];
      selectedText?: string;
      selectionStart?: number;
      selectionEnd?: number;
      modelOverride?: ModelRouteItem;
    },
  ) =>
    requestJson<DraftRefineChatResponse>(`/api/novels/${encodeURIComponent(slug)}/pick/refine-chat`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  planNextChapter: (slug: string, payload?: { directorNote?: string }) =>
    requestJson<{ job: JobSnapshot }>(`/api/novels/${slug}/plan`, {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    }),

  getChapterBeats: (slug: string, num: number) =>
    requestJson<{ beats: ChapterBeatsData }>(`/api/novels/${slug}/chapters/${num}/beats`),

  saveChapterBeats: (slug: string, num: number, beats: ChapterBeatsData) =>
    requestJson<{ ok: boolean; beats: ChapterBeatsData }>(
      `/api/novels/${slug}/chapters/${num}/beats`,
      {
        method: "PUT",
        body: JSON.stringify({ beats }),
      },
    ),

  listDirectorNotes: (slug: string) =>
    requestJson<{ notes: DirectorNoteItem[] }>(`/api/novels/${slug}/director-notes`),

  addDirectorNote: (
    slug: string,
    payload: {
      scope: "global" | "volume" | "chapter";
      targetVolume?: number;
      targetChapter?: number;
      content: string;
    },
  ) =>
    requestJson<{ ok: boolean; note: DirectorNoteItem; notes: DirectorNoteItem[] }>(
      `/api/novels/${slug}/director-notes`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  deleteDirectorNote: (slug: string, id: string) =>
    requestJson<{ ok: boolean; notes: DirectorNoteItem[] }>(
      `/api/novels/${slug}/director-notes/${id}`,
      { method: "DELETE" },
    ),

  reviseChapter: (
    slug: string,
    num: number,
    payload: { instruction: string; mode: "polish" | "rewrite"; resyncState?: boolean },
  ) =>
    requestJson<{ job: JobSnapshot }>(`/api/novels/${slug}/chapters/${num}/revise`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resyncChapter: (slug: string, num: number) =>
    requestJson<{ job: JobSnapshot }>(`/api/novels/${slug}/chapters/${num}/resync`, {
      method: "POST",
    }),

  saveCanonicalFacts: (slug: string, facts: CanonicalFactItem[]) =>
    requestJson<{ ok: boolean; count: number }>(`/api/novels/${slug}/facts`, {
      method: "PUT",
      body: JSON.stringify({ facts }),
    }),

  stopRun: (slug: string) =>
    requestJson<{ ok: boolean; message: string }>(`/api/novels/${slug}/stop`, {
      method: "POST",
    }),

  getDeletedChapters: (slug: string) =>
    requestJson<{ items: DeletedChapters[]; snapshotChapters: number[] }>(
      `/api/novels/${slug}/deleted-chapters`,
    ),

  restoreDeletedChapters: (slug: string, id: string) =>
    requestJson<{ ok: boolean; restored: DeletedChapters }>(
      `/api/novels/${slug}/deleted-chapters/${encodeURIComponent(id)}/restore`,
      { method: "POST" },
    ),

  rollback: (slug: string, targetChapter: number, expectedLastChapter?: number) =>
    requestJson<{ ok: boolean; rolledBackTo: number }>(`/api/novels/${slug}/rollback`, {
      method: "POST",
      body: JSON.stringify({ targetChapter, expectedLastChapter }),
    }),

  search: (slug: string, q: string) =>
    requestJson<{
      hits: Array<{ chapterNumber: number; title: string; excerpt: string; score: number }>;
    }>(`/api/novels/${slug}/search?q=${encodeURIComponent(q)}`),

  exportUrl: (slug: string, format: "txt" | "webnovel" | "md" | "docx" | "epub") =>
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

  // ==========================================================================
  // Novel IDE Chat & Diagnostics APIs
  // ==========================================================================
  getChatModels: (slug: string) =>
    requestJson<{ defaultRoute: ModelRouteItem; options: ChatModelOption[] }>(
      `/api/novels/${encodeURIComponent(slug)}/chats/models`,
    ),

  listChats: (slug: string) =>
    requestJson<{ sessions: ChatSessionSummary[] }>(
      `/api/novels/${encodeURIComponent(slug)}/chats`,
    ),

  createChat: (
    slug: string,
    payload?: { title?: string; mode?: ChatMode; modelOverride?: ModelRouteItem },
  ) =>
    requestJson<{ session: ChatSession }>(`/api/novels/${encodeURIComponent(slug)}/chats`, {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    }),

  getChat: (slug: string, sessionId: string) =>
    requestJson<{ session: ChatSession; checkpoints: ChatCheckpoint[] }>(
      `/api/novels/${encodeURIComponent(slug)}/chats/${encodeURIComponent(sessionId)}`,
    ),

  deleteChat: (slug: string, sessionId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/novels/${encodeURIComponent(slug)}/chats/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    ),

  streamChatMessage: async (
    slug: string,
    sessionId: string,
    payload: {
      content: string;
      mode: ChatMode;
      contextRefs?: ChatContextRef[];
      activeChapterNumber?: number;
      modelOverride?: ModelRouteItem;
    },
    handlers: {
      onEvent: (event: ChatStreamEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<void> => {
    const res = await fetch(
      `/api/novels/${encodeURIComponent(slug)}/chats/${encodeURIComponent(sessionId)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: handlers.signal,
      },
    );
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new ApiError(msg, res.status);
    }
    if (!res.body) {
      throw new ApiError("浏览器不支持流式响应读取", 500);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const dispatchBlock = (block: string) => {
      const lines = block.split(/\r?\n/);
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) return;
      const rawData = dataLines.join("\n");
      try {
        const parsed = JSON.parse(rawData) as ChatStreamEvent;
        handlers.onEvent(parsed);
      } catch {
        // ignore malformed SSE frame
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sepIdx: number;
        while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          if (block.trim()) dispatchBlock(block);
        }
      }
      const tail = decoder.decode();
      if (tail) buffer += tail;
      if (buffer.trim()) dispatchBlock(buffer);
    } finally {
      reader.releaseLock();
    }
  },

  applyChatProposal: (
    slug: string,
    sessionId: string,
    proposalId: string,
    payload?: { acceptedHunkIds?: string[] },
  ) =>
    requestJson<{
      ok: boolean;
      proposal: ChatProposal;
      checkpoint: ChatCheckpoint;
      updatedChapter?: {
        chapterNumber: number;
        title: string;
        body: string;
        lintReport: LintReport;
        consistencyReport: ConsistencyCheckReportData;
      };
      updatedChapters?: Array<{
        chapterNumber: number;
        title: string;
        body: string;
      }>;
    }>(
      `/api/novels/${encodeURIComponent(slug)}/chats/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(proposalId)}/apply`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      },
    ),

  rejectChatProposal: (slug: string, sessionId: string, proposalId: string) =>
    requestJson<{ ok: boolean; proposal: ChatProposal }>(
      `/api/novels/${encodeURIComponent(slug)}/chats/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(proposalId)}/reject`,
      { method: "POST" },
    ),

  restoreChatCheckpoint: (slug: string, sessionId: string, checkpointId: string) =>
    requestJson<{ ok: boolean; checkpoint: ChatCheckpoint }>(
      `/api/novels/${encodeURIComponent(slug)}/chats/${encodeURIComponent(sessionId)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      { method: "POST" },
    ),

  runChapterDiagnostics: (slug: string, chapterNumber: number, body?: string) =>
    requestJson<ChapterDiagnosticsResponse>(
      `/api/novels/${encodeURIComponent(slug)}/chapters/${chapterNumber}/diagnostics`,
      {
        method: "POST",
        body: JSON.stringify(body !== undefined ? { body } : {}),
      },
    ),
};
