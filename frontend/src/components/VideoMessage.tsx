import React, { useEffect, useMemo, useRef } from "react";
import { AlertCircle, Download } from "lucide-react";
import { useMediaLoader } from "@/hooks/useMediaLoader";
import { shouldAutoDownload } from "@/lib/mediaPrefs";
import { ProgressRing, fmtBytes } from "@/components/ProgressRing";

interface VideoMessageProps {
  url: string;
  nativeWidth?: number | null;
  nativeHeight?: number | null;
  controlsList?: string;
}

// ── Aspect-ratio cache (localStorage) ────────────────────────────────────────
const RATIO_KEY = "prolifier_video_ratios";
function readRatioCache(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(RATIO_KEY) || "{}"); }
  catch { return {}; }
}
function getCachedRatio(url: string): string {
  return readRatioCache()[url] ?? "16/9";
}
function saveCachedRatio(url: string, w: number, h: number) {
  if (!w || !h) return;
  try {
    const cache = readRatioCache();
    cache[url] = `${w}/${h}`;
    const keys = Object.keys(cache);
    if (keys.length > 300) delete cache[keys[0]];
    localStorage.setItem(RATIO_KEY, JSON.stringify(cache));
  } catch {}
}

export function VideoMessage({
  url,
  nativeWidth,
  nativeHeight,
  controlsList = "nodownload noplaybackrate nopictureinpicture",
}: VideoMessageProps) {
  const { state, objectUrl, progress, startDownload, cancelDownload } = useMediaLoader(url, url);

  // Container ratio is locked at mount — never changes regardless of download state.
  // Priority: props from DB > localStorage cache > default 16/9
  const containerRatio = useMemo(() => {
    if (nativeWidth && nativeHeight) {
      saveCachedRatio(url, nativeWidth, nativeHeight);
      return `${nativeWidth}/${nativeHeight}`;
    }
    return getCachedRatio(url);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally empty — locked once at mount

  const startRef = useRef(startDownload);
  const cancelRef = useRef(cancelDownload);
  const stateRef = useRef(state);
  useEffect(() => { startRef.current = startDownload; }, [startDownload]);
  useEffect(() => { cancelRef.current = cancelDownload; }, [cancelDownload]);
  useEffect(() => { stateRef.current = state; }, [state]);

  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-download when scrolled into view
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (stateRef.current === "idle" && shouldAutoDownload()) startRef.current();
        } else {
          if (stateRef.current === "downloading") cancelRef.current();
        }
      },
      { rootMargin: "250px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleOverlayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state === "idle" || state === "error") startDownload();
  };

  const handleLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    if (v.videoWidth && v.videoHeight) saveCachedRatio(url, v.videoWidth, v.videoHeight);
  };

  // ── Fixed container — dimensions never change ─────────────────────────────
  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        aspectRatio: containerRatio,
        position: "relative",
        overflow: "hidden",
        borderRadius: 10,
        background: "#111",
      }}
    >
      {/* ── Loaded: video fills container exactly ── */}
      {state === "loaded" && objectUrl && (
        <video
          src={objectUrl}
          controls
          controlsList={controlsList}
          disablePictureInPicture
          onLoadedMetadata={handleLoadedMetadata}
          style={{ width: "100%", height: "100%", display: "block" }}
        />
      )}

      {/* ── Not yet loaded: overlay sits inside the same fixed container ── */}
      {(state !== "loaded" || !objectUrl) && (
        <div
          onClick={handleOverlayClick}
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            cursor: state === "downloading" ? "default" : "pointer",
            background: "rgba(0,0,0,0.18)",
          }}
        >
          {state === "downloading" ? (
            <>
              <ProgressRing progress={progress} size={56} />
              {progress && (
                <span style={{ color: "rgba(255,255,255,0.72)", fontSize: 11, letterSpacing: 0.2 }}>
                  {fmtBytes(progress.loaded)}{progress.total ? ` / ${fmtBytes(progress.total)}` : ""}
                </span>
              )}
            </>
          ) : state === "error" ? (
            <div style={{
              width: 52, height: 52, borderRadius: "50%",
              background: "rgba(200,40,40,0.65)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <AlertCircle size={22} color="#fff" />
            </div>
          ) : (
            <div style={{
              width: 52, height: 52, borderRadius: "50%",
              background: "rgba(0,0,0,0.6)",
              backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)",
              display: "flex", alignItems: "center", justifyContent: "center",
              boxShadow: "0 2px 18px rgba(0,0,0,0.55)",
            }}>
              <Download size={22} color="#fff" strokeWidth={2.2} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
