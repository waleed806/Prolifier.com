import React, { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { shouldAutoDownload } from "@/lib/mediaPrefs";

interface MediaMessageProps {
  url: string;
  nativeWidth?: number | null;
  nativeHeight?: number | null;
  onClick?: () => void;
  /** fill=true: image fills a parent container with explicit dimensions (MediaCollage cells) */
  fill?: boolean;
}

// localStorage-backed revealed set — persists across refreshes
const REVEALED_KEY = "prolifier_img_revealed";
function loadRevealedSet(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(REVEALED_KEY) || "[]")); }
  catch { return new Set(); }
}
const revealedSet = loadRevealedSet();
function markRevealedPersist(url: string) {
  revealedSet.add(url);
  try {
    const arr = [...revealedSet].slice(-800);
    localStorage.setItem(REVEALED_KEY, JSON.stringify(arr));
  } catch {}
}

// localStorage-backed image dimension cache
const IMG_RATIO_KEY = "prolifier_img_ratios";
function readImgRatioCache(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(IMG_RATIO_KEY) || "{}"); }
  catch { return {}; }
}
function getCachedImgRatio(url: string): string | null {
  return readImgRatioCache()[url] ?? null;
}
function saveCachedImgRatio(url: string, w: number, h: number) {
  if (!w || !h) return;
  try {
    const cache = readImgRatioCache();
    cache[url] = `${w}/${h}`;
    const keys = Object.keys(cache);
    if (keys.length > 500) delete cache[keys[0]];
    localStorage.setItem(IMG_RATIO_KEY, JSON.stringify(cache));
  } catch {}
}

export function MediaMessage({ url, nativeWidth, nativeHeight, onClick, fill = false }: MediaMessageProps) {
  const [isRevealed, setRevealed] = useState(() => revealedSet.has(url));
  const containerRef = useRef<HTMLDivElement>(null);

  const isRevealedRef = useRef(isRevealed);
  useEffect(() => { isRevealedRef.current = isRevealed; }, [isRevealed]);

  const reveal = () => {
    markRevealedPersist(url);
    setRevealed(true);
  };

  // Determine locked aspect ratio for container
  // Priority: props from DB > localStorage cache > null (auto-size from img element)
  const lockedRatio: string | null = (() => {
    if (nativeWidth && nativeHeight) {
      saveCachedImgRatio(url, nativeWidth, nativeHeight);
      return `${nativeWidth}/${nativeHeight}`;
    }
    return getCachedImgRatio(url);
  })();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !isRevealedRef.current && shouldAutoDownload()) {
          reveal();
          observer.disconnect();
        }
      },
      { rootMargin: "250px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleClick = () => {
    if (!isRevealed) reveal();
    else onClick?.();
  };

  const handleImgLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth && img.naturalHeight) {
      saveCachedImgRatio(url, img.naturalWidth, img.naturalHeight);
    }
  };

  // ── FILL MODE (MediaCollage fixed-height cells) ───────────────────────────
  if (fill) {
    return (
      <div
        ref={containerRef}
        style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden", cursor: "pointer" }}
        onClick={handleClick}
      >
        <img
          src={url}
          alt=""
          style={{
            position: "absolute", inset: 0,
            width: "100%", height: "100%",
            objectFit: "cover", display: "block",
            filter: isRevealed ? "none" : "blur(8px)",
            transform: isRevealed ? "none" : "scale(1.08)",
            transition: "filter 0.22s ease, transform 0.22s ease",
          }}
          draggable={false}
          onLoad={handleImgLoad}
        />
        {!isRevealed && <DownloadOverlay />}
      </div>
    );
  }

  // ── DEFAULT MODE ──────────────────────────────────────────────────────────
  // Container is locked to the known aspect ratio so there's no size change
  // when the image loads or when blur is removed.
  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        width: "100%",
        ...(lockedRatio ? { aspectRatio: lockedRatio } : {}),
        overflow: "hidden",
        borderRadius: 10,
        background: "#111",
        cursor: "pointer",
      }}
      onClick={handleClick}
    >
      <img
        src={url}
        alt=""
        style={{
          display: "block",
          width: "100%",
          height: lockedRatio ? "100%" : "auto",
          objectFit: lockedRatio ? "cover" : undefined,
          filter: isRevealed ? "none" : "blur(8px)",
          transform: isRevealed ? "none" : "scale(1.06)",
          transition: "filter 0.22s ease, transform 0.22s ease",
        }}
        draggable={false}
        onLoad={handleImgLoad}
      />
      {!isRevealed && <DownloadOverlay />}
    </div>
  );
}

function DownloadOverlay() {
  return (
    <div style={{
      position: "absolute", inset: 0,
      display: "flex", alignItems: "center", justifyContent: "center",
      pointerEvents: "none",
    }}>
      <div style={{
        width: 48, height: 48, borderRadius: "50%",
        background: "rgba(0,0,0,0.55)",
        backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
        display: "flex", alignItems: "center", justifyContent: "center",
        boxShadow: "0 2px 14px rgba(0,0,0,0.45)",
      }}>
        <Download size={20} color="#fff" strokeWidth={2.2} />
      </div>
    </div>
  );
}
