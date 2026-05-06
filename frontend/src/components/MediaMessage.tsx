import React, { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { shouldAutoDownload } from "@/lib/mediaPrefs";
import { downloadManager } from "@/lib/downloadManager";

interface MediaMessageProps {
  url: string;
  nativeWidth?: number | null;
  nativeHeight?: number | null;
  onClick?: () => void;
  /** fill=true: image fills a parent container with explicit dimensions (MediaCollage cells) */
  fill?: boolean;
  /** isMe=true: own sent image — always show revealed, no download prompt */
  isMe?: boolean;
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

export function MediaMessage({ url, nativeWidth, nativeHeight, onClick, fill = false, isMe = false }: MediaMessageProps) {
  const [isRevealed, setRevealed] = useState(() => isMe || revealedSet.has(url));
  const containerRef = useRef<HTMLDivElement>(null);
  const isRevealedRef = useRef(isRevealed);
  useEffect(() => { isRevealedRef.current = isRevealed; }, [isRevealed]);

  // If already revealed from a previous session, cache in IDB on mount.
  const cachedInIdb = useRef(false);
  useEffect(() => {
    if (isRevealed && !cachedInIdb.current && !downloadManager.wasDownloaded(url)) {
      cachedInIdb.current = true;
      downloadManager.subscribe(url, url, { onComplete: () => {}, onError: () => {} });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reveal = () => {
    markRevealedPersist(url);
    setRevealed(true);
    // Store in IndexedDB via downloadManager so storage stats count images.
    // Deduped by fileId — safe to call multiple times.
    if (!cachedInIdb.current) {
      cachedInIdb.current = true;
      downloadManager.subscribe(url, url, { onComplete: () => {}, onError: () => {} });
    }
  };

  const hasDims = !!(nativeWidth && nativeHeight);
  const ratio = hasDims ? nativeWidth! / nativeHeight! : null;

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
        />
        {!isRevealed && <DownloadOverlay />}
      </div>
    );
  }

  // ── DEFAULT MODE ──────────────────────────────────────────────────────────
  // When dimensions are known: lock to aspect ratio, objectFit:cover, no layout shift.
  // When dimensions are unknown (old messages): let the image show at natural size.
  if (hasDims) {
    return (
      <div
        ref={containerRef}
        style={{
          width: 280,
          aspectRatio: ratio!,
          position: "relative",
          overflow: "hidden",
          background: "#111",
          cursor: "pointer",
          flexShrink: 0,
        }}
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
        />
        {!isRevealed && <DownloadOverlay />}
      </div>
    );
  }

  // No stored dimensions — natural proportions, max 280px wide
  return (
    <div
      ref={containerRef}
      style={{ position: "relative", cursor: "pointer", flexShrink: 0 }}
      onClick={handleClick}
    >
      <img
        src={url}
        alt=""
        style={{
          display: "block",
          width: "100%",
          height: "auto",
          maxWidth: 280,
          filter: isRevealed ? "none" : "blur(8px)",
          transform: isRevealed ? "none" : "scale(1.08)",
          transition: "filter 0.22s ease, transform 0.22s ease",
        }}
        draggable={false}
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
