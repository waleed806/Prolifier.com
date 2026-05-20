import React from "react";
import { MediaMessage } from "@/components/MediaMessage";

interface MediaCollageProps {
  urls: string[];
  onOpen: (url: string) => void;
  maxWidth?: number;
}

export function MediaCollage({ urls, onOpen, maxWidth = 280 }: MediaCollageProps) {
  const count = urls.length;
  if (count === 0) return null;

  const cellStyle: React.CSSProperties = {
    overflow: "hidden",
    position: "relative",
    backgroundColor: "#111",
  };

  const gap = 2;

  // ── 1 ────────────────────────────────────────────────────────────────────
  if (count === 1) {
    return (
      <div style={{ width: "100%", maxWidth, borderRadius: 12, overflow: "hidden" }}>
        <MediaMessage url={urls[0]} onClick={() => onOpen(urls[0])} />
      </div>
    );
  }

  // ── 2 ────────────────────────────────────────────────────────────────────
  if (count === 2) {
    return (
      <div style={{ display: "flex", gap, width: "100%", maxWidth, borderRadius: 12, overflow: "hidden" }}>
        <div style={{ ...cellStyle, flex: 1, aspectRatio: "1/1" }}>
          <MediaMessage url={urls[0]} onClick={() => onOpen(urls[0])} fill />
        </div>
        <div style={{ ...cellStyle, flex: 1, aspectRatio: "1/1" }}>
          <MediaMessage url={urls[1]} onClick={() => onOpen(urls[1])} fill />
        </div>
      </div>
    );
  }

  // ── 3 ────────────────────────────────────────────────────────────────────
  if (count === 3) {
    return (
      <div style={{ display: "flex", gap, width: "100%", maxWidth, borderRadius: 12, overflow: "hidden" }}>
        <div style={{ ...cellStyle, flex: "0 0 calc(60% - 1px)", aspectRatio: "1/1" }}>
          <MediaMessage url={urls[0]} onClick={() => onOpen(urls[0])} fill />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap, flex: 1 }}>
          <div style={{ ...cellStyle, flex: 1, aspectRatio: "1/1" }}>
            <MediaMessage url={urls[1]} onClick={() => onOpen(urls[1])} fill />
          </div>
          <div style={{ ...cellStyle, flex: 1, aspectRatio: "1/1" }}>
            <MediaMessage url={urls[2]} onClick={() => onOpen(urls[2])} fill />
          </div>
        </div>
      </div>
    );
  }

  // ── 4 ────────────────────────────────────────────────────────────────────
  if (count === 4) {
    return (
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap, width: "100%", maxWidth, borderRadius: 12, overflow: "hidden" }}>
        {urls.map((url, i) => (
          <div key={i} style={{ ...cellStyle, aspectRatio: "1/1" }}>
            <MediaMessage url={url} onClick={() => onOpen(url)} fill />
          </div>
        ))}
      </div>
    );
  }

  // ── 5+ ───────────────────────────────────────────────────────────────────
  const shown = urls.slice(0, 4);
  const more = count - 4;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap, width: "100%", maxWidth, borderRadius: 12, overflow: "hidden" }}>
      {shown.map((url, i) => {
        const isLast = i === 3;
        return (
          <div key={i} style={{ ...cellStyle, aspectRatio: "1/1" }}>
            <MediaMessage url={url} onClick={() => onOpen(url)} fill />
            {isLast && more > 0 && (
              <div style={{
                position: "absolute", inset: 0,
                background: "rgba(0,0,0,0.55)",
                display: "flex", alignItems: "center", justifyContent: "center",
                color: "#fff", fontSize: 22, fontWeight: 700,
                pointerEvents: "none",
              }}>
                +{more}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
