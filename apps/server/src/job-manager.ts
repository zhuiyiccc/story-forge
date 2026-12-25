import type { EngineEvent } from "@story-forge/core";

export type JobKind = "init" | "run" | "plan" | "revise" | "resync" | "ingest";
export type JobStatus = "running" | "completed" | "failed" | "stopped";

export type ServerStreamEvent =
  | EngineEvent
  | { type: "job_started"; jobId: string; slug: string; kind: JobKind; targetChapters?: number }
  | { type: "job_stop_requested"; jobId: string; slug: string }
  | {
      type: "job_finished";
      jobId: string;
      slug: string;
      kind: JobKind;
      status: Exclude<JobStatus, "running">;
      message?: string;
    };

export interface BufferedEvent {
  seq: number;
  jobId: string;
  timestamp: string;
  event: ServerStreamEvent;
}

export interface LiveStreamPreview {
  chapterNumber: number;
  stage: "DRAFT" | "POLISH";
  attempt?: number;
  label?: string;
  text: string;
  charCount: number;
  streaming: boolean;
  updatedAt: string;
}

export interface NovelJobSnapshot {
  jobId: string;
  slug: string;
  kind: JobKind;
  status: JobStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  targetChapters?: number;
  stopRequested: boolean;
  livePreview?: LiveStreamPreview | null;
}

type Subscriber = (item: BufferedEvent) => void;

interface InternalJobState {
  snapshot: NovelJobSnapshot;
  controller: AbortController;
  forceController: AbortController;
  events: BufferedEvent[];
  subscribers: Set<Subscriber>;
  nextSeq: number;
}

const MAX_BUFFERED_EVENTS = 300;
const MAX_LIVE_PREVIEW_CHARS = 60_000;

function cloneSnapshot(snapshot: NovelJobSnapshot): NovelJobSnapshot {
  return {
    ...snapshot,
    livePreview: snapshot.livePreview ? { ...snapshot.livePreview } : snapshot.livePreview,
  };
}

export class JobManager {
  private readonly jobs = new Map<string, InternalJobState>();
  private readonly slugNextSeq = new Map<string, number>();

  private allocateSeq(slug: string): number {
    const cur = this.slugNextSeq.get(slug) ?? 1;
    this.slugNextSeq.set(slug, cur + 1);
    return cur;
  }

  clearIdleJobs(): void {
    for (const [slug, state] of this.jobs.entries()) {
      if (state.snapshot.status !== "running" && state.subscribers.size === 0) {
        this.jobs.delete(slug);
      }
    }
  }

  deleteNovel(slug: string): void {
    const state = this.jobs.get(slug);
    if (state) {
      if (state.snapshot.status === "running") {
        state.controller.abort();
        state.forceController.abort();
      }
      state.subscribers.clear();
      this.jobs.delete(slug);
    }
    this.slugNextSeq.delete(slug);
  }

  getSnapshot(slug: string): NovelJobSnapshot | null {
    const state = this.jobs.get(slug);
    return state ? cloneSnapshot(state.snapshot) : null;
  }

  isRunning(slug: string): boolean {
    return this.jobs.get(slug)?.snapshot.status === "running";
  }

  listSnapshots(): NovelJobSnapshot[] {
    return Array.from(this.jobs.values()).map((j) => cloneSnapshot(j.snapshot));
  }

  startJob(
    slug: string,
    kind: JobKind,
    runner: (ctx: {
      signal: AbortSignal;
      forceSignal: AbortSignal;
      emit: (event: EngineEvent) => void;
    }) => Promise<{ stoppedEarly?: boolean; message?: string } | void>,
    targetChapters?: number,
  ): NovelJobSnapshot {
    if (this.isRunning(slug)) {
      throw new Error(`Novel "${slug}" already has a running job.`);
    }

    const jobId = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const existing = this.jobs.get(slug);
    const existingSubs = existing?.subscribers ?? new Set<Subscriber>();

    const state: InternalJobState = {
      snapshot: {
        jobId,
        slug,
        kind,
        status: "running",
        startedAt: new Date().toISOString(),
        targetChapters,
        stopRequested: false,
      },
      controller: new AbortController(),
      forceController: new AbortController(),
      events: [],
      subscribers: existingSubs,
      nextSeq: this.slugNextSeq.get(slug) ?? 1,
    };

    this.jobs.set(slug, state);
    this.pushEvent(state, {
      type: "job_started",
      jobId,
      slug,
      kind,
      targetChapters,
    });

    void (async () => {
      try {
        const res = await runner({
          signal: state.controller.signal,
          forceSignal: state.forceController.signal,
          emit: (event) => this.pushEvent(state, event),
        });
        const finalStatus: Exclude<JobStatus, "running"> =
          res?.stoppedEarly || state.controller.signal.aborted || state.forceController.signal.aborted
            ? "stopped"
            : "completed";
        state.snapshot.status = finalStatus;
        state.snapshot.finishedAt = new Date().toISOString();
        this.pushEvent(state, {
          type: "job_finished",
          jobId,
          slug,
          kind,
          status: finalStatus,
          message: res?.message,
        });
      } catch (err) {
        if (state.forceController.signal.aborted) {
          state.snapshot.status = "stopped";
          state.snapshot.finishedAt = new Date().toISOString();
          this.pushEvent(state, {
            type: "job_finished",
            jobId,
            slug,
            kind,
            status: "stopped",
            message: "已强制中断当前模型调用并安全暂停（已完成阶段可断点续跑）。",
          });
          return;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        state.snapshot.status = "failed";
        state.snapshot.error = errMsg;
        state.snapshot.finishedAt = new Date().toISOString();
        this.pushEvent(state, {
          type: "job_finished",
          jobId,
          slug,
          kind,
          status: "failed",
          message: errMsg,
        });
      }
    })();

    return cloneSnapshot(state.snapshot);
  }

  requestStop(slug: string, force = false): boolean {
    const state = this.jobs.get(slug);
    if (!state || state.snapshot.status !== "running") return false;
    const wasAlreadyRequested = state.snapshot.stopRequested;
    if (!wasAlreadyRequested) {
      state.snapshot.stopRequested = true;
      state.controller.abort();
      this.pushEvent(state, {
        type: "job_stop_requested",
        jobId: state.snapshot.jobId,
        slug,
      });
    }
    if (force || wasAlreadyRequested) {
      state.forceController.abort();
    }
    return true;
  }

  subscribe(slug: string, fn: Subscriber): { replay: BufferedEvent[]; unsubscribe: () => void } {
    let state = this.jobs.get(slug);
    if (!state) {
      // Create a passive placeholder so clients can subscribe before a job even begins
      state = {
        snapshot: {
          jobId: "idle",
          slug,
          kind: "run",
          status: "completed",
          startedAt: new Date().toISOString(),
          stopRequested: false,
        },
        controller: new AbortController(),
        forceController: new AbortController(),
        events: [],
        subscribers: new Set<Subscriber>(),
        nextSeq: 1,
      };
      this.jobs.set(slug, state);
    }

    state.subscribers.add(fn);
    const replay = [...state.events];

    return {
      replay,
      unsubscribe: () => {
        const latest = this.jobs.get(slug);
        if (!latest) return;
        latest.subscribers.delete(fn);
        if (
          latest.snapshot.jobId === "idle" &&
          latest.subscribers.size === 0 &&
          latest.events.length === 0
        ) {
          this.jobs.delete(slug);
        }
      },
    };
  }

  private pushEvent(state: InternalJobState, event: ServerStreamEvent): void {
    const now = new Date().toISOString();
    const isTransientStreamEvent =
      event.type === "text_stream_start" ||
      event.type === "text_stream_delta" ||
      event.type === "text_stream_end";

    if (event.type === "text_stream_start") {
      state.snapshot.livePreview = {
        chapterNumber: event.chapterNumber,
        stage: event.stage,
        attempt: event.attempt,
        label: event.label,
        text: "",
        charCount: 0,
        streaming: true,
        updatedAt: now,
      };
    } else if (event.type === "text_stream_delta") {
      const cur = state.snapshot.livePreview;
      if (
        !cur ||
        cur.chapterNumber !== event.chapterNumber ||
        cur.stage !== event.stage
      ) {
        state.snapshot.livePreview = {
          chapterNumber: event.chapterNumber,
          stage: event.stage,
          text: event.delta.slice(-MAX_LIVE_PREVIEW_CHARS),
          charCount: event.accumulatedChars,
          streaming: true,
          updatedAt: now,
        };
      } else {
        const nextText = cur.text + event.delta;
        cur.text =
          nextText.length > MAX_LIVE_PREVIEW_CHARS
            ? nextText.slice(-MAX_LIVE_PREVIEW_CHARS)
            : nextText;
        cur.charCount = event.accumulatedChars;
        cur.streaming = true;
        cur.updatedAt = now;
      }
    } else if (event.type === "text_stream_end") {
      if (state.snapshot.livePreview) {
        state.snapshot.livePreview.streaming = false;
        if (event.totalChars > 0) {
          state.snapshot.livePreview.charCount = event.totalChars;
        }
        state.snapshot.livePreview.updatedAt = now;
      }
    } else if (
      event.type === "chapter_started" ||
      event.type === "chapter_committed" ||
      event.type === "chapter_revised" ||
      event.type === "job_finished"
    ) {
      state.snapshot.livePreview = null;
    }

    const seq = this.allocateSeq(state.snapshot.slug);
    state.nextSeq = seq + 1;
    const item: BufferedEvent = {
      seq,
      jobId: state.snapshot.jobId,
      timestamp: now,
      event,
    };

    // Keep raw token stream chunks out of the 300-event milestone replay ring buffer;
    // reconnecting clients receive the accumulated livePreview via the SSE snapshot event.
    if (!isTransientStreamEvent) {
      state.events.push(item);
      if (state.events.length > MAX_BUFFERED_EVENTS) {
        state.events.shift();
      }
    }

    for (const sub of state.subscribers) {
      try {
        sub(item);
      } catch {
        // ignore broken stream listeners
      }
    }
  }
}
