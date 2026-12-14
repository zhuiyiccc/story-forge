import path from "node:path";
import type { Hono } from "hono";
import { z } from "zod";
import {
  buildDefaultCoverPrompt,
  buildDefaultScenePrompt,
  generateImageAsset,
  parseUploadedDataUrl,
} from "../image-gen.js";
import {
  SAFE_SERVED_IMAGE_EXTS,
  getContentType,
  type ServerRouteContext,
} from "./context.js";

const MediaGenerateOrUploadSchema = z.object({
  mode: z.enum(["ai", "upload"]).default("ai"),
  prompt: z.string().max(2000).optional(),
  caption: z.string().max(200).optional(),
  size: z.string().max(32).optional(),
  dataUrl: z.string().optional(),
});

export function registerMediaRoutes(app: Hono, ctx: ServerRouteContext): void {
  const { options, settingsStore } = ctx;

  // 15b. Novel media assets (cover & chapter illustrations: serve, generate via AI, upload, delete)
  app.get("/api/novels/:slug/assets/:filename", async (c) => {
    const slug = c.req.param("slug");
    const fileName = c.req.param("filename");
    const safeBase = path.basename(fileName);
    const ext = path.extname(safeBase).toLowerCase();
    if (
      !safeBase ||
      safeBase !== fileName ||
      safeBase === "." ||
      safeBase === ".." ||
      !SAFE_SERVED_IMAGE_EXTS.has(ext)
    ) {
      return c.json({ error: "不支持的资源类型（仅允许 PNG/JPG/WebP 图片）" }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const data = await repo.readAssetFile(safeBase);
    if (!data) return c.json({ error: "资源不存在" }, 404);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": getContentType(safeBase),
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  });

  app.get("/api/novels/:slug/media", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const [config, media, imgCfg] = await Promise.all([
      repo.readConfig(),
      repo.readMediaManifest(),
      settingsStore.getImageSettings(),
    ]);
    return c.json({
      media,
      suggestedCoverPrompt: buildDefaultCoverPrompt({
        title: config.title,
        genre: config.genre,
        premise: config.premise,
        styleSuffix: imgCfg.settings.styleSuffix,
      }),
      imageReady: imgCfg.hasKey,
      imageModel: imgCfg.settings.model,
    });
  });

  app.post("/api/novels/:slug/media/cover", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = MediaGenerateOrUploadSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "封面参数校验失败", details: parsed.error.issues }, 400);
    }

    const [config, imgCfg] = await Promise.all([
      repo.readConfig(),
      settingsStore.getImageSettings(),
    ]);

    try {
      let data: Buffer;
      let mediaType: string;
      let ext: string;
      let usedPrompt: string | undefined;
      let usedModel: string | undefined;

      if (parsed.data.mode === "upload") {
        if (!parsed.data.dataUrl) {
          return c.json({ error: "缺少上传图片数据" }, 400);
        }
        const uploaded = parseUploadedDataUrl(parsed.data.dataUrl);
        data = uploaded.data;
        mediaType = uploaded.mediaType;
        ext = uploaded.ext;
        usedModel = "local-upload";
      } else {
        const prompt =
          parsed.data.prompt?.trim() ||
          buildDefaultCoverPrompt({
            title: config.title,
            genre: config.genre,
            premise: config.premise,
            styleSuffix: imgCfg.settings.styleSuffix,
          });
        const generated = await generateImageAsset({
          baseURL: imgCfg.settings.baseURL,
          apiKey: settingsStore.resolveEnvValue(imgCfg.settings.apiKeyEnv),
          model: imgCfg.settings.model,
          prompt,
          size: parsed.data.size || imgCfg.settings.coverSize,
          fetchImpl: options.imageFetcher,
        });
        data = generated.data;
        mediaType = generated.mediaType;
        ext = generated.ext;
        usedPrompt = generated.revisedPrompt ?? prompt;
        usedModel = imgCfg.settings.model;
      }

      const fileName = `cover.${ext}`;
      const createdAt = new Date().toISOString();
      const coverMeta = await ctx.withMediaLock(slug, async () => {
        const latestMedia = await repo.readMediaManifest();
        if (latestMedia.cover && latestMedia.cover.file !== fileName) {
          await repo.deleteAssetFile(latestMedia.cover.file);
        }
        await repo.writeAssetFile(fileName, data);
        latestMedia.cover = {
          file: fileName,
          mediaType,
          prompt: usedPrompt,
          model: usedModel,
          createdAt,
        };
        await repo.writeMediaManifest(latestMedia);
        return latestMedia.cover;
      });
      return c.json({
        ok: true,
        coverUrl: `/api/novels/${slug}/assets/${encodeURIComponent(fileName)}?v=${encodeURIComponent(createdAt)}`,
        coverMeta,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/novels/:slug/media/cover", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await ctx.withMediaLock(slug, async () => {
      const media = await repo.readMediaManifest();
      if (media.cover) {
        await repo.deleteAssetFile(media.cover.file);
        delete media.cover;
        await repo.writeMediaManifest(media);
      }
    });
    return c.json({ ok: true });
  });

  app.post("/api/novels/:slug/media/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = MediaGenerateOrUploadSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "插画参数校验失败", details: parsed.error.issues }, 400);
    }

    const [config, body, summaries, imgCfg] = await Promise.all([
      repo.readConfig(),
      repo.readChapterText(num),
      repo.readChapterSummaries(),
      settingsStore.getImageSettings(),
    ]);
    if (body === null) return c.json({ error: `第 ${num} 章不存在` }, 404);
    const chTitle = summaries.find((s) => s.chapterNumber === num)?.title ?? `第${num}章`;

    try {
      let data: Buffer;
      let mediaType: string;
      let ext: string;
      let usedPrompt: string | undefined;
      let usedModel: string | undefined;

      if (parsed.data.mode === "upload") {
        if (!parsed.data.dataUrl) {
          return c.json({ error: "缺少上传图片数据" }, 400);
        }
        const uploaded = parseUploadedDataUrl(parsed.data.dataUrl);
        data = uploaded.data;
        mediaType = uploaded.mediaType;
        ext = uploaded.ext;
        usedModel = "local-upload";
      } else {
        const prompt =
          parsed.data.prompt?.trim() ||
          buildDefaultScenePrompt({
            title: config.title,
            genre: config.genre,
            chapterTitle: chTitle,
            chapterBody: body,
            styleSuffix: imgCfg.settings.styleSuffix,
          });
        const generated = await generateImageAsset({
          baseURL: imgCfg.settings.baseURL,
          apiKey: settingsStore.resolveEnvValue(imgCfg.settings.apiKeyEnv),
          model: imgCfg.settings.model,
          prompt,
          size: parsed.data.size || imgCfg.settings.sceneSize,
          fetchImpl: options.imageFetcher,
        });
        data = generated.data;
        mediaType = generated.mediaType;
        ext = generated.ext;
        usedPrompt = generated.revisedPrompt ?? prompt;
        usedModel = imgCfg.settings.model;
      }

      const pad = String(num).padStart(3, "0");
      const fileName = `ch-${pad}.${ext}`;
      const createdAt = new Date().toISOString();
      const entry = {
        file: fileName,
        mediaType,
        prompt: usedPrompt,
        caption: parsed.data.caption?.trim() || `第${num}章 · ${chTitle}`,
        model: usedModel,
        createdAt,
      };
      await ctx.withMediaLock(slug, async () => {
        const latestMedia = await repo.readMediaManifest();
        const existing = latestMedia.chapterImages[String(num)];
        if (existing && existing.file !== fileName) {
          await repo.deleteAssetFile(existing.file);
        }
        await repo.writeAssetFile(fileName, data);
        latestMedia.chapterImages[String(num)] = entry;
        await repo.writeMediaManifest(latestMedia);
      });
      return c.json({
        ok: true,
        illustration: {
          url: `/api/novels/${slug}/assets/${encodeURIComponent(fileName)}?v=${encodeURIComponent(createdAt)}`,
          caption: entry.caption,
          prompt: entry.prompt,
          model: entry.model,
          createdAt,
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/novels/:slug/media/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await ctx.withMediaLock(slug, async () => {
      const media = await repo.readMediaManifest();
      const existing = media.chapterImages[String(num)];
      if (existing) {
        await repo.deleteAssetFile(existing.file);
        delete media.chapterImages[String(num)];
        await repo.writeMediaManifest(media);
      }
    });
    return c.json({ ok: true });
  });
}
