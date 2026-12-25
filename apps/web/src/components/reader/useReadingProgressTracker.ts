import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { api } from "../../api";
import { confirmDialog } from "../../utils/appFeedback";
import { queuePendingReadingProgress } from "../../offline/offlineStore";
import {
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
  saveLocalReadingProgress,
} from "../../readingProgress";
import type { ChapterDetail, ReadingProgress } from "../../types";

export interface UseReadingProgressTrackerParams {
  slug: string;
  selectedChapter: number;
  detail: ChapterDetail | null;
  loading: boolean;
  editing: boolean;
  isEditDirty: boolean;
  isOffline: boolean;
  highlightQuery: string;
  paragraphsLength: number;
  initialReadingProgress?: ReadingProgress | null;
  skipRestoreOnMount: boolean;
  paragraphRefs: MutableRefObject<Array<HTMLParagraphElement | null>>;
  onSelectChapter: (num: number) => void;
}

export function useReadingProgressTracker({
  slug,
  selectedChapter,
  detail,
  loading,
  editing,
  isEditDirty,
  isOffline,
  highlightQuery,
  paragraphsLength,
  initialReadingProgress,
  skipRestoreOnMount,
  paragraphRefs,
  onSelectChapter,
}: UseReadingProgressTrackerParams) {
  const [scrollPercent, setScrollPercent] = useState(0);
  const [maxChapterRead, setMaxChapterRead] = useState<number>(() => {
    const merged = resolveLatestReadingProgress(
      initialReadingProgress,
      loadLocalReadingProgress(slug),
    );
    return merged?.maxChapterRead ?? 0;
  });
  const [restoredBanner, setRestoredBanner] = useState<{
    chapterNumber: number;
    scrollPercent: number;
  } | null>(null);

  const readyToTrackRef = useRef(false);
  const shouldRestoreRef = useRef(!skipRestoreOnMount);
  const restoredChapterKeyRef = useRef<string | null>(null);
  const lastSavedSigRef = useRef<string>("");
  const serverSyncTimerRef = useRef<number | null>(null);
  const restoredBannerTimerRef = useRef<number | null>(null);
  const latestProgressPayloadRef = useRef<{
    chapterNumber: number;
    chapterTitle?: string;
    scrollPercent: number;
    paragraphIndex: number;
    audioParagraphIndex?: number;
    maxChapterRead?: number;
  } | null>(null);

  const detailRef = useRef<ChapterDetail | null>(null);
  detailRef.current = detail;
  const paragraphsCountRef = useRef(paragraphsLength);
  paragraphsCountRef.current = paragraphsLength;
  const maxChapterReadRef = useRef(maxChapterRead);
  maxChapterReadRef.current = maxChapterRead;

  const detectCurrentPosition = useCallback((): {
    paragraphIndex: number;
    scrollPercent: number;
  } => {
    const count = paragraphsCountRef.current;
    const scrollY = window.scrollY;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    if (scrollY < 40) {
      return { paragraphIndex: 0, scrollPercent: 0 };
    }

    const pct =
      maxScroll <= 20
        ? 100
        : scrollY >= maxScroll - 24
          ? 100
          : Math.max(0, Math.min(100, Math.round((scrollY / maxScroll) * 100)));

    let paragraphIndex = 0;
    const headerOffset = 128;
    for (let i = 0; i < count; i++) {
      const el = paragraphRefs.current[i];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom > headerOffset) {
        paragraphIndex = i;
        break;
      }
      paragraphIndex = i;
    }

    return { paragraphIndex, scrollPercent: pct };
  }, [paragraphRefs]);

  const persistProgress = useCallback(
    (
      payload: {
        chapterNumber: number;
        chapterTitle?: string;
        scrollPercent: number;
        paragraphIndex: number;
        audioParagraphIndex?: number;
      },
      options?: { immediateServer?: boolean; keepalive?: boolean },
    ) => {
      const sig = `${slug}:${payload.chapterNumber}:${payload.paragraphIndex}:${payload.scrollPercent}:${payload.audioParagraphIndex ?? ""}`;
      if (!options?.immediateServer && lastSavedSigRef.current === sig) return;
      lastSavedSigRef.current = sig;

      const saved = saveLocalReadingProgress(slug, payload);
      setMaxChapterRead((prev) => Math.max(prev, saved.maxChapterRead));
      const reqBody = {
        chapterNumber: saved.chapterNumber,
        chapterTitle: saved.chapterTitle,
        scrollPercent: saved.scrollPercent,
        paragraphIndex: saved.paragraphIndex,
        audioParagraphIndex: saved.audioParagraphIndex,
        maxChapterRead: saved.maxChapterRead,
      };
      latestProgressPayloadRef.current = reqBody;

      if (serverSyncTimerRef.current !== null) {
        window.clearTimeout(serverSyncTimerRef.current);
        serverSyncTimerRef.current = null;
      }

      const syncToServer = (
        bodyPayload: Parameters<typeof api.saveReadingProgress>[1],
        keepalive?: boolean,
      ) => {
        if (isOffline) {
          void queuePendingReadingProgress(slug, saved);
          return;
        }
        void api
          .saveReadingProgress(slug, bodyPayload, { keepalive })
          .then((res) => {
            if (res?.readingProgress?.updatedAt) {
              saveLocalReadingProgress(slug, res.readingProgress);
            }
          })
          .catch(() => {
            void queuePendingReadingProgress(slug, saved);
          });
      };

      if (options?.immediateServer) {
        syncToServer(reqBody, options.keepalive);
      } else {
        serverSyncTimerRef.current = window.setTimeout(() => {
          serverSyncTimerRef.current = null;
          if (latestProgressPayloadRef.current) {
            syncToServer(latestProgressPayloadRef.current);
          }
        }, 650);
      }
    },
    [slug, isOffline],
  );

  const navigateToChapter = useCallback(
    async (num: number, nextTitle?: string): Promise<boolean> => {
      if (num !== selectedChapter && isEditDirty) {
        const ok = await confirmDialog({
          title: "当前章节有未保存的手改内容",
          message: "确定放弃当前编辑并切换章节吗？（手改草稿已自动暂存在本地）",
          confirmLabel: "切换章节",
          cancelLabel: "继续编辑",
          tone: "warning",
        });
        if (!ok) return false;
      }
      shouldRestoreRef.current = false;
      if (num !== selectedChapter) {
        readyToTrackRef.current = false;
      }
      setRestoredBanner(null);
      setScrollPercent(0);
      persistProgress(
        {
          chapterNumber: num,
          chapterTitle: nextTitle,
          scrollPercent: 0,
          paragraphIndex: 0,
        },
        { immediateServer: true },
      );
      if (num !== selectedChapter) {
        onSelectChapter(num);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
      return true;
    },
    [selectedChapter, isEditDirty, onSelectChapter, persistProgress],
  );

  // Reset restoration state when switching to a different novel
  useEffect(() => {
    shouldRestoreRef.current = !skipRestoreOnMount;
    restoredChapterKeyRef.current = null;
    readyToTrackRef.current = false;
    lastSavedSigRef.current = "";
    setRestoredBanner(null);
    const merged = resolveLatestReadingProgress(
      initialReadingProgress,
      loadLocalReadingProgress(slug),
    );
    setMaxChapterRead(merged?.maxChapterRead ?? 0);
  }, [slug, skipRestoreOnMount, initialReadingProgress]);

  // Restore saved reading position once chapter content finishes loading
  useEffect(() => {
    if (loading || !detail || detail.chapterNumber !== selectedChapter) {
      readyToTrackRef.current = false;
      return;
    }

    let cancelled = false;
    const merged = resolveLatestReadingProgress(
      initialReadingProgress,
      loadLocalReadingProgress(slug),
    );
    if (merged) {
      setMaxChapterRead((prev) => Math.max(prev, merged.maxChapterRead));
    }

    const chKey = `${slug}:${detail.chapterNumber}`;
    const shouldRestore =
      shouldRestoreRef.current &&
      restoredChapterKeyRef.current !== chKey &&
      !highlightQuery.trim() &&
      Boolean(
        merged &&
          merged.chapterNumber === detail.chapterNumber &&
          (merged.paragraphIndex > 0 || merged.scrollPercent >= 3),
      );

    if (shouldRestore && merged) {
      shouldRestoreRef.current = false;
      restoredChapterKeyRef.current = chKey;

      let raf2 = 0;
      let settleTimer = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          if (cancelled) return;
          const targetIdx = Math.min(
            Math.max(0, merged.paragraphIndex),
            Math.max(0, paragraphsLength - 1),
          );
          const targetEl = paragraphRefs.current[targetIdx];
          if (targetEl && merged.paragraphIndex > 0) {
            const top = Math.max(0, targetEl.getBoundingClientRect().top + window.scrollY - 128);
            window.scrollTo({ top, behavior: "auto" });
          } else if (merged.scrollPercent > 0) {
            const maxScroll = Math.max(
              0,
              document.documentElement.scrollHeight - window.innerHeight,
            );
            window.scrollTo({
              top: Math.round((merged.scrollPercent / 100) * maxScroll),
              behavior: "auto",
            });
          }
          setScrollPercent(merged.scrollPercent);
          setRestoredBanner({
            chapterNumber: detail.chapterNumber,
            scrollPercent: merged.scrollPercent,
          });
          if (restoredBannerTimerRef.current !== null) {
            window.clearTimeout(restoredBannerTimerRef.current);
          }
          restoredBannerTimerRef.current = window.setTimeout(() => {
            setRestoredBanner(null);
          }, 4500);

          settleTimer = window.setTimeout(() => {
            if (!cancelled) {
              readyToTrackRef.current = true;
            }
          }, 220);
        });
      });

      return () => {
        cancelled = true;
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
        window.clearTimeout(settleTimer);
      };
    }

    shouldRestoreRef.current = false;
    setScrollPercent(0);
    if (!merged || merged.chapterNumber !== detail.chapterNumber) {
      persistProgress({
        chapterNumber: detail.chapterNumber,
        chapterTitle: detail.title,
        scrollPercent: 0,
        paragraphIndex: 0,
      });
    }
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        readyToTrackRef.current = true;
      }
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    loading,
    detail,
    selectedChapter,
    slug,
    initialReadingProgress,
    highlightQuery,
    paragraphsLength,
    paragraphRefs,
    persistProgress,
  ]);

  // Continuously track scroll reading progress (trailing debounce) and flush on hide / unmount
  useEffect(() => {
    let rafId = 0;
    let localSaveTimer: number | null = null;

    const handleScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const currentDetail = detailRef.current;
        if (!currentDetail || currentDetail.chapterNumber !== selectedChapter || editing) return;
        const pos = detectCurrentPosition();
        setScrollPercent(pos.scrollPercent);
        if (!readyToTrackRef.current) return;

        latestProgressPayloadRef.current = {
          chapterNumber: currentDetail.chapterNumber,
          chapterTitle: currentDetail.title,
          scrollPercent: pos.scrollPercent,
          paragraphIndex: pos.paragraphIndex,
          maxChapterRead: Math.max(maxChapterReadRef.current, currentDetail.chapterNumber),
        };

        if (localSaveTimer !== null) {
          window.clearTimeout(localSaveTimer);
        }
        localSaveTimer = window.setTimeout(() => {
          localSaveTimer = null;
          const activeDetail = detailRef.current;
          if (
            !readyToTrackRef.current ||
            !activeDetail ||
            activeDetail.chapterNumber !== selectedChapter ||
            editing
          ) {
            return;
          }
          const settled = detectCurrentPosition();
          setScrollPercent(settled.scrollPercent);
          persistProgress({
            chapterNumber: activeDetail.chapterNumber,
            chapterTitle: activeDetail.title,
            scrollPercent: settled.scrollPercent,
            paragraphIndex: settled.paragraphIndex,
          });
        }, 220);
      });
    };

    const flushNow = () => {
      if (localSaveTimer !== null) {
        window.clearTimeout(localSaveTimer);
        localSaveTimer = null;
        if (latestProgressPayloadRef.current) {
          saveLocalReadingProgress(slug, latestProgressPayloadRef.current);
          void api
            .saveReadingProgress(slug, latestProgressPayloadRef.current, { keepalive: true })
            .catch(() => {});
        }
      }
      const currentDetail = detailRef.current;
      if (
        !readyToTrackRef.current ||
        !currentDetail ||
        currentDetail.chapterNumber !== selectedChapter ||
        editing
      ) {
        return;
      }
      const pos = detectCurrentPosition();
      persistProgress(
        {
          chapterNumber: currentDetail.chapterNumber,
          chapterTitle: currentDetail.title,
          scrollPercent: pos.scrollPercent,
          paragraphIndex: pos.paragraphIndex,
        },
        { immediateServer: true, keepalive: true },
      );
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushNow();
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (localSaveTimer !== null) {
        window.clearTimeout(localSaveTimer);
        localSaveTimer = null;
        if (latestProgressPayloadRef.current) {
          saveLocalReadingProgress(slug, latestProgressPayloadRef.current);
          void api
            .saveReadingProgress(slug, latestProgressPayloadRef.current, { keepalive: true })
            .catch(() => {});
        }
      }
      if (restoredBannerTimerRef.current !== null) {
        window.clearTimeout(restoredBannerTimerRef.current);
        restoredBannerTimerRef.current = null;
      }
      if (serverSyncTimerRef.current !== null) {
        window.clearTimeout(serverSyncTimerRef.current);
        serverSyncTimerRef.current = null;
        if (latestProgressPayloadRef.current) {
          void api
            .saveReadingProgress(slug, latestProgressPayloadRef.current, { keepalive: true })
            .catch(() => {});
        }
      }
    };
  }, [slug, selectedChapter, editing, detectCurrentPosition, persistProgress]);

  return {
    scrollPercent,
    setScrollPercent,
    maxChapterRead,
    restoredBanner,
    setRestoredBanner,
    shouldRestoreRef,
    detectCurrentPosition,
    persistProgress,
    navigateToChapter,
  };
}
