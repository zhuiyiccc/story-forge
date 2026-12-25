import { useSyncExternalStore } from "react";
import type { LiveStreamPreview } from "../types";

type Listener = () => void;

let currentPreview: LiveStreamPreview | null = null;
const listeners = new Set<Listener>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getLiveStreamPreview(): LiveStreamPreview | null {
  return currentPreview;
}

export function subscribeLiveStreamPreview(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLiveStreamPreview(next: LiveStreamPreview | null): void {
  if (currentPreview === next) return;
  currentPreview = next;
  emitChange();
}

export function appendLiveStreamDelta(input: {
  chapterNumber: number;
  stage: "DRAFT" | "POLISH";
  delta: string;
  accumulatedChars: number;
  timestamp: string;
}): void {
  const prev = currentPreview;
  if (!prev || prev.chapterNumber !== input.chapterNumber || prev.stage !== input.stage) {
    currentPreview = {
      chapterNumber: input.chapterNumber,
      stage: input.stage,
      text: input.delta,
      charCount: input.accumulatedChars || input.delta.length,
      streaming: true,
      updatedAt: input.timestamp,
    };
  } else {
    const nextText = prev.text + input.delta;
    currentPreview = {
      ...prev,
      text: nextText.length > 60_000 ? nextText.slice(-60_000) : nextText,
      charCount: input.accumulatedChars || nextText.length,
      streaming: true,
      updatedAt: input.timestamp,
    };
  }
  emitChange();
}

export function finishLiveStreamPreview(totalChars: number, timestamp: string): void {
  if (!currentPreview) return;
  currentPreview = {
    ...currentPreview,
    streaming: false,
    charCount: totalChars > 0 ? totalChars : currentPreview.charCount,
    updatedAt: timestamp,
  };
  emitChange();
}

export function useLiveStreamPreview(): LiveStreamPreview | null {
  return useSyncExternalStore(
    subscribeLiveStreamPreview,
    getLiveStreamPreview,
    () => null,
  );
}
