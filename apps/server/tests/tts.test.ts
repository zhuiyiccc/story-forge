import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { closeAllNovelRepositories } from "@story-forge/core";
import { createServerApp } from "../src/app.js";
import {
  detectAudioFormat,
  normalizeTextForSpeech,
  resolveVoiceForProvider,
} from "../src/tts-gen.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const d of tempDirs.splice(0)) {
    await fs.rm(d, { recursive: true, force: true });
  }
});

describe("TTS helpers & synthesis endpoints", () => {
  it("normalizes markdown, quotes, and dashes for smooth Chinese narration", () => {
    const raw = "## 第1章\n\n「系统有时候——」他压低声音，**停了半拍**……\n---";
    const cleaned = normalizeTextForSpeech(raw);
    expect(cleaned).not.toContain("##");
    expect(cleaned).not.toContain("**");
    expect(cleaned).not.toContain("---");
    expect(cleaned).not.toContain("——");
    expect(cleaned).toContain("“系统有时候，”");
    expect(cleaned).toContain("停了半拍……");
  });

  it("normalizes SiliconFlow voices across model switches while keeping custom speech URIs", () => {
    expect(
      resolveVoiceForProvider("https://api.siliconflow.cn/v1", "FunAudioLLM/CosyVoice2-0.5B", "alex"),
    ).toBe("FunAudioLLM/CosyVoice2-0.5B:alex");

    expect(
      resolveVoiceForProvider(
        "https://api.siliconflow.cn/v1",
        "IndexTeam/IndexTTS-2",
        "FunAudioLLM/CosyVoice2-0.5B:claire",
      ),
    ).toBe("IndexTeam/IndexTTS-2:claire");

    expect(
      resolveVoiceForProvider(
        "https://api.siliconflow.cn/v1",
        "FunAudioLLM/CosyVoice2-0.5B",
        "speech:my-cloned-voice:abc123",
      ),
    ).toBe("speech:my-cloned-voice:abc123");

    expect(resolveVoiceForProvider("https://api.openai.com/v1", "gpt-4o-mini-tts", "coral")).toBe(
      "coral",
    );
  });

  it("detects audio formats from binary magic bytes", () => {
    const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00]);
    expect(detectAudioFormat(mp3)).toEqual({ mediaType: "audio/mpeg", ext: "mp3" });

    const wav = Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1");
    expect(detectAudioFormat(wav)).toEqual({ mediaType: "audio/wav", ext: "wav" });

    const ogg = Buffer.from("OggS\x00\x02", "latin1");
    expect(detectAudioFormat(ogg)).toEqual({ mediaType: "audio/ogg", ext: "ogg" });
  });

  it("auto-detects an already-configured TTS provider key and caches OpenAI-compatible synthesis", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-tts-test-"));
    tempDirs.push(tmpRoot);

    const fakeMp3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00]);
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      envFilePath: path.join(tmpRoot, ".env"),
      env: { OPENAI_API_KEY: "sk-openai-live-test-key" },
      ttsFetcher: async (url, init) => {
        calls.push({
          url: String(url),
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return new Response(new Uint8Array(fakeMp3), {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        });
      },
    });

    // Auto-selects openai-tts since OPENAI_API_KEY is already configured
    const getRes = await app.request("/api/settings/tts");
    expect(getRes.status).toBe(200);
    const cfg = (await getRes.json()) as {
      settings: { presetId: string; model: string; voice: string };
      hasKey: boolean;
      isConfigured: boolean;
    };
    expect(cfg.settings.presetId).toBe("openai-tts");
    expect(cfg.settings.model).toBe("gpt-4o-mini-tts");
    expect(cfg.hasKey).toBe(true);
    expect(cfg.isConfigured).toBe(true);

    // First synthesis call hits upstream with gpt-4o-mini-tts instructions
    const syn1 = await app.request("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "门岗的窗开了一半——雾渗了进来。" }),
    });
    expect(syn1.status).toBe(200);
    expect(syn1.headers.get("content-type")).toBe("audio/mpeg");
    expect(syn1.headers.get("x-tts-cache")).toBe("miss");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/audio/speech");
    expect(calls[0]!.body.input).toBe("门岗的窗开了一半，雾渗了进来。");
    expect(typeof calls[0]!.body.instructions).toBe("string");

    // Identical second request is served from server LRU cache
    const syn2 = await app.request("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "门岗的窗开了一半——雾渗了进来。" }),
    });
    expect(syn2.status).toBe(200);
    expect(syn2.headers.get("x-tts-cache")).toBe("hit");
    expect(calls).toHaveLength(1);
  });

  it("saves DashScope Qwen-TTS settings and downloads generated audio URL", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-tts-dashscope-"));
    tempDirs.push(tmpRoot);

    const fakeWav = Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1");
    const visitedUrls: string[] = [];

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      envFilePath: path.join(tmpRoot, ".env"),
      env: {},
      ttsFetcher: async (url) => {
        const s = String(url);
        visitedUrls.push(s);
        if (s.includes("multimodal-generation/generation")) {
          return new Response(
            JSON.stringify({
              output: {
                audio: {
                  url: "https://dashscope-result.example.com/audio/sample.wav",
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(new Uint8Array(fakeWav), {
          status: 200,
          headers: { "Content-Type": "audio/wav" },
        });
      },
    });

    const saveRes = await app.request("/api/settings/tts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presetId: "dashscope-tts",
        protocol: "dashscope",
        baseURL: "https://dashscope.aliyuncs.com/api/v1",
        apiKeyEnv: "DASHSCOPE_API_KEY",
        model: "qwen3-tts-flash",
        voice: "Ethan",
        apiKey: "sk-dashscope-test-123456",
      }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { ok: boolean; hasKey: boolean };
    expect(saved.ok).toBe(true);
    expect(saved.hasKey).toBe(true);

    const synRes = await app.request("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "夜雾漫过三号泊位。" }),
    });
    expect(synRes.status).toBe(200);
    expect(synRes.headers.get("content-type")).toBe("audio/wav");
    expect(visitedUrls).toEqual([
      "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
      "https://dashscope-result.example.com/audio/sample.wav",
    ]);
  });
});
