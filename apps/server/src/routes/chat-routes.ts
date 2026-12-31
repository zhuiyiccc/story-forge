import crypto from "node:crypto";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  ChatContextRefSchema,
  ChatModeSchema,
  ModelRouteSchema,
  applyChatProposal,
  restoreChatCheckpoint,
  runNovelChatTurn,
  type ChatSession,
  type ModelRoute,
  type ProviderConfig,
} from "@story-forge/core";
import type { ServerRouteContext } from "./context.js";

const CreateChatBodySchema = z.object({
  title: z.string().max(80).optional(),
  mode: ChatModeSchema.default("ask"),
  modelOverride: ModelRouteSchema.optional(),
});

const SendMessageBodySchema = z.object({
  content: z.string().min(1).max(16_000),
  mode: ChatModeSchema.default("ask"),
  contextRefs: z.array(ChatContextRefSchema).max(20).optional(),
  activeChapterNumber: z.number().int().positive().optional(),
  modelOverride: ModelRouteSchema.optional(),
});

const ApplyProposalBodySchema = z.object({
  acceptedHunkIds: z.array(z.string().min(1)).optional(),
});

export interface ChatModelOption {
  id: string;
  label: string;
  group: "novel" | "provider";
  route: ModelRoute;
  isDefault?: boolean;
}

export function registerChatRoutes(app: Hono, ctx: ServerRouteContext): void {
  const { settingsStore } = ctx;

  // 1. Available model options for quick switcher in Chat Panel
  app.get("/api/novels/:slug/chats/models", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [config, providerList] = await Promise.all([
      repo.readConfig(),
      settingsStore.listProviders(),
    ]);

    const options: ChatModelOption[] = [];
    const seenKeys = new Set<string>();
    const addOption = (opt: ChatModelOption) => {
      const key = `${opt.route.provider}::${opt.route.model}::${opt.route.thinking ? 1 : 0}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      options.push(opt);
    };

    const defaultRoute = config.models.assistant ?? config.models.writer;
    addOption({
      id: "default",
      label: `默认对话 (${defaultRoute.provider} / ${defaultRoute.model}${defaultRoute.thinking ? " · 思考" : ""})`,
      group: "novel",
      route: defaultRoute,
      isDefault: true,
    });

    const roleLabels: Array<[keyof typeof config.models, string]> = [
      ["writer", "执笔主力"],
      ["architect", "架构深度思考"],
      ["critic", "审校分析"],
      ["outliner", "细纲规划"],
      ["lineEditor", "润色精修"],
    ];
    for (const [roleKey, roleTitle] of roleLabels) {
      const r = config.models[roleKey];
      if (!r) continue;
      addOption({
        id: `role:${roleKey}`,
        label: `${roleTitle} (${r.provider} / ${r.model}${r.thinking ? " · 思考" : ""})`,
        group: "novel",
        route: r,
      });
    }

    for (const p of providerList.providers) {
      if (!p.hasKey && !p.isLocal) continue;
      const models = p.suggestedModels?.length ? p.suggestedModels.slice(0, 4) : [];
      for (const modelId of models) {
        const isThinking = /reasoner|v4-pro|r1|thinking|o1|o3|o4/i.test(modelId);
        addOption({
          id: `provider:${p.id}:${modelId}`,
          label: `${p.label} · ${modelId}`,
          group: "provider",
          route: {
            provider: p.id,
            model: modelId,
            thinking: isThinking,
            maxTokens: isThinking ? 16384 : 8192,
          },
        });
      }
    }

    return c.json({
      defaultRoute,
      options,
    });
  });

  // 2. List chat sessions
  app.get("/api/novels/:slug/chats", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const sessions = await repo.listChatSessions();
    return c.json({ sessions });
  });

  // 3. Create a chat session
  app.post("/api/novels/:slug/chats", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const parsed = CreateChatBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "创建对话参数无效", details: parsed.error.issues }, 400);
    }

    const now = new Date().toISOString();
    const session: ChatSession = {
      id: `chat_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      title: parsed.data.title?.trim() || "新对话",
      mode: parsed.data.mode,
      ...(parsed.data.modelOverride ? { modelOverride: parsed.data.modelOverride } : {}),
      messages: [],
      proposals: [],
      createdAt: now,
      updatedAt: now,
    };
    await repo.writeChatSession(session);
    return c.json({ session }, 201);
  });

  // 4. Read single chat session + checkpoints
  app.get("/api/novels/:slug/chats/:sessionId", async (c) => {
    const slug = c.req.param("slug");
    const sessionId = c.req.param("sessionId");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    try {
      const session = await repo.readChatSession(sessionId);
      if (!session) return c.json({ error: "对话会话不存在" }, 404);
      const checkpoints = await repo.listChatCheckpoints(sessionId);
      return c.json({ session, checkpoints });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "会话 ID 无效" }, 400);
    }
  });

  // 5. Delete chat session
  app.delete("/api/novels/:slug/chats/:sessionId", async (c) => {
    const slug = c.req.param("slug");
    const sessionId = c.req.param("sessionId");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    try {
      const deleted = await ctx.withChatSessionLock(slug, sessionId, () =>
        repo.deleteChatSession(sessionId),
      );
      if (!deleted) return c.json({ error: "对话会话不存在" }, 404);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "会话 ID 无效" }, 400);
    }
  });

  // 6. Send message with SSE streaming & tool calling
  app.post("/api/novels/:slug/chats/:sessionId/messages", async (c) => {
    const slug = c.req.param("slug");
    const sessionId = c.req.param("sessionId");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    let session: ChatSession | null = null;
    try {
      session = await repo.readChatSession(sessionId);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "会话 ID 无效" }, 400);
    }
    if (!session) return c.json({ error: "对话会话不存在" }, 404);

    const parsed = SendMessageBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "消息参数校验失败", details: parsed.error.issues }, 400);
    }

    const config = await repo.readConfig();
    let providerOverride: ProviderConfig | undefined;
    const routeOverride = parsed.data.modelOverride;
    if (routeOverride && !config.providers[routeOverride.provider]) {
      const resolved = await settingsStore.getProviderConfig(routeOverride.provider);
      if (!resolved) {
        return c.json(
          { error: `未找到模型提供商「${routeOverride.provider}」的配置，请先在模型设置中配置。` },
          400,
        );
      }
      providerOverride = resolved;
    }

    const gateway = ctx.makeGateway(config);
    const activeSession = session;

    return streamSSE(c, async (stream) => {
      const ac = new AbortController();
      let closed = false;
      stream.onAbort(() => {
        closed = true;
        ac.abort();
      });

      const writeEvent = async (eventName: string, payload: unknown) => {
        if (closed) return;
        try {
          await stream.writeSSE({
            event: eventName,
            data: JSON.stringify(payload),
          });
        } catch {
          closed = true;
          ac.abort();
        }
      };

      // Queue writes sequentially to preserve SSE frame order
      let writeChain = Promise.resolve();
      const enqueue = (eventName: string, payload: unknown) => {
        writeChain = writeChain.then(() => writeEvent(eventName, payload));
      };

      try {
        await runNovelChatTurn({
          repo,
          gateway,
          session: activeSession,
          userText: parsed.data.content,
          mode: parsed.data.mode,
          contextRefs: parsed.data.contextRefs,
          activeChapterNumber: parsed.data.activeChapterNumber,
          routeOverride,
          providerOverride,
          signal: ac.signal,
          persistSession: (updater) =>
            ctx.withChatSessionLock(slug, sessionId, async () => {
              const latest = (await repo.readChatSession(sessionId)) ?? activeSession;
              const next = updater(latest);
              await repo.writeChatSession(next);
              return next;
            }),
          onEvent: (ev) => {
            enqueue(ev.type, ev);
          },
        });
        await writeChain;
      } catch (err) {
        if (!closed) {
          enqueue("chat_error", {
            type: "chat_error",
            message: err instanceof Error ? err.message : String(err),
          });
          await writeChain;
        }
      }
    });
  });

  // 7. Apply proposal (with automatic checkpoint & optional partial hunk selection)
  app.post("/api/novels/:slug/chats/:sessionId/proposals/:proposalId/apply", async (c) => {
    const slug = c.req.param("slug");
    const sessionId = c.req.param("sessionId");
    const proposalId = c.req.param("proposalId");
    if (ctx.isNovelBusy(slug)) {
      return c.json(
        { error: "当前正在运行后台生成或扩容任务，请先等待完成或暂停后再应用 AI 修改提案" },
        409,
      );
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const parsedBody = ApplyProposalBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsedBody.success) {
      return c.json({ error: "参数无效", details: parsedBody.error.issues }, 400);
    }

    return ctx.withNovelLock(slug, () =>
      ctx.withChatSessionLock(slug, sessionId, async () => {
        if (ctx.isNovelBusy(slug)) {
          return c.json(
            { error: "当前正在运行后台生成或扩容任务，请先等待完成或暂停后再应用 AI 修改提案" },
            409,
          );
        }
        let session: ChatSession | null = null;
        try {
          session = await repo.readChatSession(sessionId);
        } catch (err) {
          return c.json({ error: err instanceof Error ? err.message : "会话 ID 无效" }, 400);
        }
        if (!session) return c.json({ error: "对话会话不存在" }, 404);

        const proposal = session.proposals.find((p) => p.id === proposalId);
        if (!proposal) return c.json({ error: "修改提案不存在" }, 404);
        if (proposal.status !== "pending") {
          return c.json({ error: `该提案当前状态为 ${proposal.status}，无法重复应用` }, 409);
        }

        try {
          const applied = await applyChatProposal({
            repo,
            sessionId,
            proposal,
            acceptedHunkIds: parsedBody.data.acceptedHunkIds,
          });

          const nextSession: ChatSession = {
            ...session,
            proposals: session.proposals.map((p) => (p.id === proposalId ? applied.proposal : p)),
            updatedAt: new Date().toISOString(),
          };
          await repo.writeChatSession(nextSession);

          return c.json({
            ok: true,
            proposal: applied.proposal,
            checkpoint: applied.checkpoint,
            updatedChapter: applied.updatedChapter,
            updatedChapters: applied.updatedChapters,
          });
        } catch (err) {
          return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
        }
      }),
    );
  });

  // 8. Reject proposal
  app.post("/api/novels/:slug/chats/:sessionId/proposals/:proposalId/reject", async (c) => {
    const slug = c.req.param("slug");
    const sessionId = c.req.param("sessionId");
    const proposalId = c.req.param("proposalId");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    return ctx.withChatSessionLock(slug, sessionId, async () => {
      let session: ChatSession | null = null;
      try {
        session = await repo.readChatSession(sessionId);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : "会话 ID 无效" }, 400);
      }
      if (!session) return c.json({ error: "对话会话不存在" }, 404);

      const proposal = session.proposals.find((p) => p.id === proposalId);
      if (!proposal) return c.json({ error: "修改提案不存在" }, 404);
      if (proposal.status !== "pending") {
        return c.json({ error: `该提案当前状态为 ${proposal.status}` }, 409);
      }

      const updated = {
        ...proposal,
        status: "rejected" as const,
        rejectedAt: new Date().toISOString(),
      };
      const nextSession: ChatSession = {
        ...session,
        proposals: session.proposals.map((p) => (p.id === proposalId ? updated : p)),
        updatedAt: new Date().toISOString(),
      };
      await repo.writeChatSession(nextSession);
      return c.json({ ok: true, proposal: updated });
    });
  });

  // 9. Restore checkpoint (Undo an applied AI edit)
  app.post("/api/novels/:slug/chats/:sessionId/checkpoints/:checkpointId/restore", async (c) => {
    const slug = c.req.param("slug");
    const sessionId = c.req.param("sessionId");
    const checkpointId = c.req.param("checkpointId");
    if (ctx.isNovelBusy(slug)) {
      return c.json(
        { error: "当前正在运行后台生成或扩容任务，请先等待完成或暂停后再从检查点撤销修改" },
        409,
      );
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    return ctx.withNovelLock(slug, () =>
      ctx.withChatSessionLock(slug, sessionId, async () => {
        if (ctx.isNovelBusy(slug)) {
          return c.json(
            { error: "当前正在运行后台生成或扩容任务，请先等待完成或暂停后再从检查点撤销修改" },
            409,
          );
        }
        let session: ChatSession | null = null;
        try {
          session = await repo.readChatSession(sessionId);
        } catch (err) {
          return c.json({ error: err instanceof Error ? err.message : "会话 ID 无效" }, 400);
        }
        if (!session) return c.json({ error: "对话会话不存在" }, 404);

        const checkpoint = await repo.readChatCheckpoint(checkpointId);
        if (!checkpoint || checkpoint.sessionId !== sessionId) {
          return c.json({ error: "检查点不存在" }, 404);
        }

        const restored = await restoreChatCheckpoint(repo, checkpoint);
        const nextSession: ChatSession = {
          ...session,
          proposals: session.proposals.map((p) =>
            p.id === checkpoint.proposalId ? { ...p, status: "superseded" as const } : p,
          ),
          updatedAt: new Date().toISOString(),
        };
        await repo.writeChatSession(nextSession);

        return c.json({ ok: true, checkpoint: restored });
      }),
    );
  });
}
