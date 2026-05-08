import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Download } from "lucide-react";
import { useMediaLoader } from "@/hooks/useMediaLoader";
import { shouldAutoDownload } from "@/lib/mediaPrefs";
import { ProgressRing, fmtBytes } from "@/components/ProgressRing";

interface VideoMessageProps {
  url: string;
  nativeWidth?: number | null;
  nativeHeight?: number | null;
  controlsList?: string;
  /** isMe=true: own sent video — auto-download immediately, no manual prompt */
  isMe?: boolean;
}

export function VideoMessage({
  url,
  nativeWidth,
  nativeHeight,
  controlsList = "nodownload noplaybackrate nopictureinpicture",
  isMe = false,
}: VideoMessageProps) {
  const { state, objectUrl, progress, startDownload, cancelDownload } = useMediaLoader(url, url);

  // Start with stored dims if available; detect from actual video once objectUrl is ready.
  const [ratio, setRatio] = useState<number>(
    nativeWidth && nativeHeight ? nativeWidth / nativeHeight : 9 / 16
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stateRef = useRef(state);
  const startRef = useRef(startDownload);
  const cancelRef = useRef(cancelDownload);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { startRef.current = startDownload; }, [startDownload]);
  useEffect(() => { cancelRef.current = cancelDownload; }, [cancelDownload]);

  // When objectUrl becomes available, probe the actual video dimensions.
  // This corrects the aspect ratio for videos that had null stored dimensions.
  useEffect(() => {
    if (!objectUrl) return;
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      if (probe.videoWidth && probe.videoHeight) {
        setRatio(probe.videoWidth / probe.videoHeight);
      }
      probe.src = "";
    };
    probe.src = objectUrl;
    return () => { probe.src = ""; };
  }, [objectUrl]);

  // Auto-download when scrolled into view; cancel if scrolled away.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (stateRef.current === "idle" && (isMe || shouldAutoDownload())) startRef.current();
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

  return (
    <div
      ref={containerRef}
      style={{
        width: 280,
        aspectRatio: ratio,
        position: "relative",
        overflow: "hidden",
        borderRadius: 12,
        background: "#111",
        flexShrink: 0,
      }}
    >
      {/* ── Loaded: video fills container exactly ── */}
      {state === "loaded" && objectUrl && (
        <video
          ref={videoRef}
          src={objectUrl}
          controls
          controlsList={controlsList}
          disablePictureInPicture
          style={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }}
        />
      )}

      {/* ── Not yet loaded: overlay at the same size ── */}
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
            background: "rgba(0,0,0,0.25)",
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
