import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Download } from "lucide-react";
import { useMediaLoader } from "@/hooks/useMediaLoader";
import { shouldAutoDownload } from "@/lib/mediaPrefs";
import { ProgressRing, fmtBytes } from "@/components/ProgressRing";

interface VideoMessageProps {
  url: string;
  controlsList?: string;
}

// ── Aspect-ratio cache (localStorage) ────────────────────────────────────────
// Keyed by URL. Stored as "w/h" string (e.g. "9/16"). Capped at 300 entries.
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

// Converts "w/h" string → CSS paddingTop percentage string for the aspect-ratio hack.
function ratioPaddingTop(ratio: string): string {
  const [w, h] = ratio.split("/").map(Number);
  if (!w || !h) return "56.25%";
  return `${(h / w * 100).toFixed(4)}%`;
}

export function VideoMessage({ url, controlsList = "nodownload noplaybackrate nopictureinpicture" }: VideoMessageProps) {
  const { state, objectUrl, progress, startDownload, cancelDownload } = useMediaLoader(url, url);

  // Ratio for the placeholder — read from cache immediately so there's no jump on revisit.
  const [ratio, setRatio] = useState<string>(() => getCachedRatio(url));

  const startRef = useRef(startDownload);
  const cancelRef = useRef(cancelDownload);
  const stateRef = useRef(state);
  useEffect(() => { startRef.current = startDownload; }, [startDownload]);
  useEffect(() => { cancelRef.current = cancelDownload; }, [cancelDownload]);
  useEffect(() => { stateRef.current = state; }, [state]);

  const containerRef = useRef<HTMLDivElement>(null);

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
    if (v.videoWidth && v.videoHeight) {
      const r = `${v.videoWidth}/${v.videoHeight}`;
      setRatio(r);
      saveCachedRatio(url, v.videoWidth, v.videoHeight);
    }
  };

  // ── After full download: video player with controls ───────────────────────
  if (state === "loaded" && objectUrl) {
    return (
      <div ref={containerRef} style={{ width: "100%", borderRadius: 10, overflow: "hidden" }}>
        <video
          src={objectUrl}
          controls
          controlsList={controlsList}
          disablePictureInPicture
          className="block w-full bg-black"
          style={{ borderRadius: 10 }}
          onLoadedMetadata={handleLoadedMetadata}
        />
      </div>
    );
  }

  // ── Restoring from IDB (state=loaded but objectUrl not ready yet) ─────────
  if (state === "loaded" && !objectUrl) {
    return (
      <div ref={containerRef} style={{ width: "100%", paddingTop: ratioPaddingTop(ratio), borderRadius: 10, background: "#111" }} />
    );
  }

  // ── Before / during download ──────────────────────────────────────────────
  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%", borderRadius: 10, overflow: "hidden" }}>
      <div style={{ width: "100%", aspectRatio: ratio, background: "#111", borderRadius: 10 }} />

      {/* Overlay — click triggers full download */}
      <div
        onClick={handleOverlayClick}
        style={{
          position: "absolute", inset: 0,
          display: "flex", flexDirection: "column",
          alignItems: "center", justifyContent: "center",
          gap: 6, cursor: "pointer",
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
    </div>
  );
}
