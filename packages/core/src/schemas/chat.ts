import { z } from "zod";
import { ModelRouteSchema } from "./config.js";

export const ChatModeSchema = z.enum(["ask", "edit", "agent"]);
export type ChatMode = z.infer<typeof ChatModeSchema>;

export const ChatContextRefSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chapter"),
    chapterNumber: z.number().int().positive(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("selection"),
    chapterNumber: z.number().int().positive(),
    paragraphStart: z.number().int().nonnegative(),
    paragraphEnd: z.number().int().nonnegative(),
    text: z.string().min(1),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("character"),
    characterId: z.string().min(1),
    name: z.string().min(1),
  }),
  z.object({
    kind: z.literal("faction"),
    factionId: z.string().min(1),
    name: z.string().min(1),
  }),
  z.object({
    kind: z.literal("fact"),
    factId: z.string().min(1),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("foreshadowing"),
    foreshadowingId: z.string().min(1),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("outline"),
    scope: z.enum(["book", "volume", "chapter"]),
    volumeNumber: z.number().int().positive().optional(),
    chapterNumber: z.number().int().positive().optional(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("file"),
    fileKey: z.enum(["world_bible", "style_guide"]),
    label: z.string().optional(),
  }),
]);
export type ChatContextRef = z.infer<typeof ChatContextRefSchema>;

export const ChapterEditHunkSchema = z.object({
  id: z.string().min(1),
  mode: z.enum(["replace", "insert_after", "delete"]),
  /** 0-based paragraph index (inclusive) in splitParagraphs(body) */
  paragraphStart: z.number().int().nonnegative(),
  /** 0-based paragraph index (inclusive) in splitParagraphs(body) */
  paragraphEnd: z.number().int().nonnegative(),
  beforeText: z.string(),
  afterText: z.string(),
  reason: z.string().optional(),
});
export type ChapterEditHunk = z.infer<typeof ChapterEditHunkSchema>;

export const ChatProposalStatusSchema = z.enum([
  "pending",
  "applied",
  "rejected",
  "superseded",
]);
export type ChatProposalStatus = z.infer<typeof ChatProposalStatusSchema>;

export const MultiChapterEditEntrySchema = z.object({
  chapterNumber: z.number().int().positive(),
  beforeTitle: z.string(),
  afterTitle: z.string(),
  beforeBody: z.string(),
  afterBody: z.string(),
  hunks: z.array(ChapterEditHunkSchema),
});
export type MultiChapterEditEntry = z.infer<typeof MultiChapterEditEntrySchema>;

export const ChatProposalPayloadSchema = z.discriminatedUnion("target", [
  z.object({
    target: z.literal("chapter"),
    chapterNumber: z.number().int().positive(),
    beforeTitle: z.string(),
    afterTitle: z.string(),
    beforeBody: z.string(),
    afterBody: z.string(),
    hunks: z.array(ChapterEditHunkSchema),
  }),
  z.object({
    target: z.literal("multi_chapter"),
    chapters: z.array(MultiChapterEditEntrySchema),
  }),
  z.object({
    target: z.literal("chapter_beats"),
    chapterNumber: z.number().int().positive(),
    beforeJson: z.string(),
    afterJson: z.string(),
  }),
  z.object({
    target: z.literal("world_bible"),
    beforeText: z.string(),
    afterText: z.string(),
  }),
  z.object({
    target: z.literal("style_guide"),
    beforeText: z.string(),
    afterText: z.string(),
  }),
  z.object({
    target: z.literal("memory"),
    entityType: z.enum(["character", "foreshadowing", "canonical_fact", "director_note"]),
    operation: z.enum(["upsert", "delete"]),
    entityLabel: z.string(),
    entityId: z.string().optional(),
    beforeJson: z.string(),
    afterJson: z.string(),
  }),
]);
export type ChatProposalPayload = z.infer<typeof ChatProposalPayloadSchema>;

export const ChatProposalSchema = z.object({
  id: z.string().min(1),
  status: ChatProposalStatusSchema.default("pending"),
  summary: z.string().min(1),
  payload: ChatProposalPayloadSchema,
  createdAt: z.string(),
  appliedAt: z.string().optional(),
  rejectedAt: z.string().optional(),
  checkpointId: z.string().optional(),
  acceptedHunkIds: z.array(z.string()).optional(),
});
export type ChatProposal = z.infer<typeof ChatProposalSchema>;

export const ChatToolCallTraceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  argumentsSummary: z.string(),
  resultSummary: z.string(),
  ok: z.boolean(),
  durationMs: z.number().nonnegative(),
});
export type ChatToolCallTrace = z.infer<typeof ChatToolCallTraceSchema>;

export const ChatMessageRecordSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  mode: ChatModeSchema.optional(),
  contextRefs: z.array(ChatContextRefSchema).optional(),
  reasoning: z.string().optional(),
  toolTraces: z.array(ChatToolCallTraceSchema).optional(),
  proposalIds: z.array(z.string()).optional(),
  model: z.string().optional(),
  degradedReason: z.string().optional(),
  usage: z
    .object({
      promptTokens: z.number().int().nonnegative(),
      cacheHitTokens: z.number().int().nonnegative(),
      completionTokens: z.number().int().nonnegative(),
      estimatedCostUsd: z.number().nonnegative(),
    })
    .optional(),
  createdAt: z.string(),
});
export type ChatMessageRecord = z.infer<typeof ChatMessageRecordSchema>;

export const ChatCheckpointSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  proposalId: z.string().min(1),
  summary: z.string(),
  target: z.enum(["chapter", "multi_chapter", "chapter_beats", "world_bible", "style_guide", "memory"]),
  chapterNumber: z.number().int().positive().optional(),
  entityType: z.enum(["character", "foreshadowing", "canonical_fact", "director_note"]).optional(),
  beforeTitle: z.string().optional(),
  beforeContent: z.string(),
  multiChapterSnapshots: z
    .array(
      z.object({
        chapterNumber: z.number().int().positive(),
        beforeTitle: z.string(),
        beforeContent: z.string(),
      }),
    )
    .optional(),
  createdAt: z.string(),
  restoredAt: z.string().optional(),
});
export type ChatCheckpoint = z.infer<typeof ChatCheckpointSchema>;

export const ChatSessionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  mode: ChatModeSchema.default("ask"),
  modelOverride: ModelRouteSchema.optional(),
  messages: z.array(ChatMessageRecordSchema).default([]),
  proposals: z.array(ChatProposalSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ChatSession = z.infer<typeof ChatSessionSchema>;

export interface ChatSessionSummary {
  id: string;
  title: string;
  mode: ChatMode;
  messageCount: number;
  pendingProposalCount: number;
  createdAt: string;
  updatedAt: string;
}

export type ChatStreamEvent =
  | { type: "chat_meta"; sessionId: string; userMessageId: string; mode: ChatMode; model: string }
  | { type: "chat_thinking_delta"; delta: string }
  | { type: "chat_text_delta"; delta: string }
  | { type: "chat_tool_start"; id: string; name: string; argumentsSummary: string }
  | {
      type: "chat_tool_result";
      id: string;
      name: string;
      ok: boolean;
      resultSummary: string;
      durationMs: number;
    }
  | { type: "chat_proposal"; proposal: ChatProposal }
  | { type: "chat_degraded"; reason: string }
  | {
      type: "chat_done";
      message: ChatMessageRecord;
      proposals: ChatProposal[];
      sessionTitle: string;
    }
  | { type: "chat_error"; message: string };
