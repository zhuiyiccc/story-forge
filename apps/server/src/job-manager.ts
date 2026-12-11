import type { EngineEvent } from "@story-forge/core";

export type JobKind = "init" | "run" | "plan" | "revise" | "resync";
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

  getSnapshot(slug: string): NovelJobSnapshot | null {
    const state = this.jobs.get(slug);
    return state ? { ...state.snapshot } : null;
  }

  isRunning(slug: string): boolean {
    return this.jobs.get(slug)?.snapshot.status === "running";
  }

  listSnapshots(): NovelJobSnapshot[] {
    return Array.from(this.jobs.values()).map((j) => ({ ...j.snapshot }));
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

    return { ...state.snapshot };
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
    const seq = this.allocateSeq(state.snapshot.slug);
    state.nextSeq = seq + 1;
    const item: BufferedEvent = {
      seq,
      jobId: state.snapshot.jobId,
      timestamp: new Date().toISOString(),
      event,
    };
    state.events.push(item);
    if (state.events.length > MAX_BUFFERED_EVENTS) {
      state.events.shift();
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
