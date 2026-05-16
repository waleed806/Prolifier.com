import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/context/UserContext";

interface MaintenanceState {
  enabled: boolean;
  description: string;
}

// ── Gear SVG ──────────────────────────────────────────────────────────────────
function Gear({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M43.3 5.8l-3.1 9.4a34.3 34.3 0 0 0-8.3 3.4l-9-4.5-9.2 9.2 4.5 9a34.3 34.3 0 0 0-3.4 8.3L5.4 43.8v13l9.4 3.1a34.3 34.3 0 0 0 3.4 8.3l-4.5 9 9.2 9.2 9-4.5a34.3 34.3 0 0 0 8.3 3.4l3.1 9.4h13l3.1-9.4a34.3 34.3 0 0 0 8.3-3.4l9 4.5 9.2-9.2-4.5-9a34.3 34.3 0 0 0 3.4-8.3l9.4-3.1v-13l-9.4-3.1a34.3 34.3 0 0 0-3.4-8.3l4.5-9-9.2-9.2-9 4.5a34.3 34.3 0 0 0-8.3-3.4L56.3 5.8H43.3zm6.5 26.4A17.8 17.8 0 1 1 32 50a17.8 17.8 0 0 1 17.8-17.8z" />
    </svg>
  );
}

// ── Wrench SVG (animated) ─────────────────────────────────────────────────────
function AnimatedWrench() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="w-16 h-16" aria-hidden="true">
      <g className="wrench-anim">
        <path
          d="M44 8a12 12 0 0 0-11.3 16L10 46.3A5.7 5.7 0 1 0 18 54L40.2 31.4A12 12 0 1 0 44 8zm0 18a6 6 0 1 1 6-6 6 6 0 0 1-6 6z"
          fill="currentColor"
        />
        <circle cx="13.7" cy="50.3" r="2.5" fill="white" opacity="0.6" />
      </g>
    </svg>
  );
}

// Injected once, never removed — even if inspector tries to remove the overlay
const STYLE_ID = "__maint_style_v2__";
const OVERLAY_ID = "__maint_overlay__";

function injectGlobalStyles() {
  // Remove old versioned style tags if present
  document.getElementById("__maint_style__")?.remove();
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    @keyframes __maint_spin_cw__ {
      from { transform: rotate(0deg); }
      to   { transform: rotate(360deg); }
    }
    @keyframes __maint_spin_ccw__ {
      from { transform: rotate(0deg); }
      to   { transform: rotate(-360deg); }
    }
    @keyframes __maint_pulse__ {
      0%, 100% { opacity: 1; transform: scale(1); }
      50%       { opacity: 0.75; transform: scale(0.93); }
    }
    @keyframes __maint_dot__ {
      0%, 80%, 100% { transform: scale(0); opacity: 0; }
      40%           { transform: scale(1); opacity: 1; }
    }
    @keyframes __maint_float__ {
      0%, 100% { transform: translateY(0px); }
      50%       { transform: translateY(-10px); }
    }
    @keyframes __maint_fadein__ {
      from { opacity: 0; transform: scale(0.95) translateY(12px); }
      to   { opacity: 1; transform: scale(1)    translateY(0); }
    }
    @keyframes __maint_shimmer__ {
      0%   { background-position: -400px 0; }
      100% { background-position:  400px 0; }
    }
    #${OVERLAY_ID} {
      position: fixed !important;
      inset: 0 !important;
      z-index: 2147483647 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      background: linear-gradient(135deg, #0a0a14 0%, #0f0f1e 50%, #0a0f1a 100%) !important;
      overflow: hidden !important;
      pointer-events: all !important;
      font-family: system-ui, -apple-system, sans-serif !important;
    }
    .wrench-anim {
      animation: __maint_float__ 3s ease-in-out infinite;
      color: #3b9b7b;
      transform-origin: center;
    }
    .__maint_gear_cw__  { animation: __maint_spin_cw__  18s linear infinite; }
    .__maint_gear_ccw__ { animation: __maint_spin_ccw__ 14s linear infinite; }
    .__maint_card__ {
      animation: __maint_fadein__ 0.5s cubic-bezier(0.34,1.56,0.64,1) both;
    }
    .__maint_icon_wrap__ {
      animation: __maint_pulse__ 2.4s ease-in-out infinite;
    }
    .__maint_dot_1__ { animation: __maint_dot__ 1.4s 0.0s ease-in-out infinite; }
    .__maint_dot_2__ { animation: __maint_dot__ 1.4s 0.2s ease-in-out infinite; }
    .__maint_dot_3__ { animation: __maint_dot__ 1.4s 0.4s ease-in-out infinite; }
    .__maint_shimmer_bar__ {
      background: linear-gradient(90deg,
        rgba(59,155,123,0) 0%,
        rgba(59,155,123,0.35) 50%,
        rgba(59,155,123,0) 100%);
      background-size: 400px 100%;
      animation: __maint_shimmer__ 2.2s linear infinite;
    }
  `;
  // Prepend so external stylesheets can't override via specificity
  document.head.prepend(style);
}

function buildOverlayHTML(description: string): string {
  const safeDesc = description
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  return `
    <!-- bg gears -->
    <div style="position:absolute;top:-80px;left:-80px;opacity:0.06;color:#3b9b7b;pointer-events:none">
      <svg class="__maint_gear_cw__" width="380" height="380" viewBox="0 0 100 100" fill="currentColor">
        <path d="M43.3 5.8l-3.1 9.4a34.3 34.3 0 0 0-8.3 3.4l-9-4.5-9.2 9.2 4.5 9a34.3 34.3 0 0 0-3.4 8.3L5.4 43.8v13l9.4 3.1a34.3 34.3 0 0 0 3.4 8.3l-4.5 9 9.2 9.2 9-4.5a34.3 34.3 0 0 0 8.3 3.4l3.1 9.4h13l3.1-9.4a34.3 34.3 0 0 0 8.3-3.4l9 4.5 9.2-9.2-4.5-9a34.3 34.3 0 0 0 3.4-8.3l9.4-3.1v-13l-9.4-3.1a34.3 34.3 0 0 0-3.4-8.3l4.5-9-9.2-9.2-9 4.5a34.3 34.3 0 0 0-8.3-3.4L56.3 5.8H43.3zm6.5 26.4A17.8 17.8 0 1 1 32 50a17.8 17.8 0 0 1 17.8-17.8z"/>
      </svg>
    </div>
    <div style="position:absolute;bottom:-100px;right:-100px;opacity:0.05;color:#3b9b7b;pointer-events:none">
      <svg class="__maint_gear_ccw__" width="460" height="460" viewBox="0 0 100 100" fill="currentColor">
        <path d="M43.3 5.8l-3.1 9.4a34.3 34.3 0 0 0-8.3 3.4l-9-4.5-9.2 9.2 4.5 9a34.3 34.3 0 0 0-3.4 8.3L5.4 43.8v13l9.4 3.1a34.3 34.3 0 0 0 3.4 8.3l-4.5 9 9.2 9.2 9-4.5a34.3 34.3 0 0 0 8.3 3.4l3.1 9.4h13l3.1-9.4a34.3 34.3 0 0 0 8.3-3.4l9 4.5 9.2-9.2-4.5-9a34.3 34.3 0 0 0 3.4-8.3l9.4-3.1v-13l-9.4-3.1a34.3 34.3 0 0 0-3.4-8.3l4.5-9-9.2-9.2-9 4.5a34.3 34.3 0 0 0-8.3-3.4L56.3 5.8H43.3zm6.5 26.4A17.8 17.8 0 1 1 32 50a17.8 17.8 0 0 1 17.8-17.8z"/>
      </svg>
    </div>
    <!-- small accent gear top-right -->
    <div style="position:absolute;top:40px;right:60px;opacity:0.08;color:#6ee7b7;pointer-events:none">
      <svg class="__maint_gear_cw__" width="120" height="120" viewBox="0 0 100 100" fill="currentColor" style="animation-duration:10s">
        <path d="M43.3 5.8l-3.1 9.4a34.3 34.3 0 0 0-8.3 3.4l-9-4.5-9.2 9.2 4.5 9a34.3 34.3 0 0 0-3.4 8.3L5.4 43.8v13l9.4 3.1a34.3 34.3 0 0 0 3.4 8.3l-4.5 9 9.2 9.2 9-4.5a34.3 34.3 0 0 0 8.3 3.4l3.1 9.4h13l3.1-9.4a34.3 34.3 0 0 0 8.3-3.4l9 4.5 9.2-9.2-4.5-9a34.3 34.3 0 0 0 3.4-8.3l9.4-3.1v-13l-9.4-3.1a34.3 34.3 0 0 0-3.4-8.3l4.5-9-9.2-9.2-9 4.5a34.3 34.3 0 0 0-8.3-3.4L56.3 5.8H43.3zm6.5 26.4A17.8 17.8 0 1 1 32 50a17.8 17.8 0 0 1 17.8-17.8z"/>
      </svg>
    </div>

    <!-- center card -->
    <div class="__maint_card__" style="
      position:relative;
      z-index:1;
      width:min(480px,90vw);
      background:rgba(15,15,30,0.85);
      border:1px solid rgba(59,155,123,0.25);
      border-radius:20px;
      padding:40px 36px 36px;
      text-align:center;
      box-shadow:0 0 0 1px rgba(255,255,255,0.04),0 32px 80px rgba(0,0,0,0.6),0 0 60px rgba(59,155,123,0.06);
      backdrop-filter:blur(12px);
    ">
      <!-- shimmer top bar -->
      <div class="__maint_shimmer_bar__" style="
        position:absolute;top:0;left:0;right:0;height:2px;border-radius:20px 20px 0 0;
      "></div>

      <!-- icon -->
      <div class="__maint_icon_wrap__" style="
        margin:0 auto 24px;
        width:76px;height:76px;
        background:rgba(59,155,123,0.12);
        border:1px solid rgba(59,155,123,0.3);
        border-radius:50%;
        display:flex;align-items:center;justify-content:center;
        box-shadow:0 0 30px rgba(59,155,123,0.15);
      ">
        <svg viewBox="0 0 100 100" fill="currentColor" width="38" height="38" aria-hidden="true"
          style="color:#3b9b7b;animation:__maint_spin_cw__ 8s linear infinite;transform-origin:center">
          <path d="M43.3 5.8l-3.1 9.4a34.3 34.3 0 0 0-8.3 3.4l-9-4.5-9.2 9.2 4.5 9a34.3 34.3 0 0 0-3.4 8.3L5.4 43.8v13l9.4 3.1a34.3 34.3 0 0 0 3.4 8.3l-4.5 9 9.2 9.2 9-4.5a34.3 34.3 0 0 0 8.3 3.4l3.1 9.4h13l3.1-9.4a34.3 34.3 0 0 0 8.3-3.4l9 4.5 9.2-9.2-4.5-9a34.3 34.3 0 0 0 3.4-8.3l9.4-3.1v-13l-9.4-3.1a34.3 34.3 0 0 0-3.4-8.3l4.5-9-9.2-9.2-9 4.5a34.3 34.3 0 0 0-8.3-3.4L56.3 5.8H43.3zm6.5 26.4A17.8 17.8 0 1 1 32 50a17.8 17.8 0 0 1 17.8-17.8z"/>
        </svg>
      </div>

      <!-- heading -->
      <h1 style="
        margin:0 0 8px;
        font-size:26px;
        font-weight:700;
        color:#ffffff;
        letter-spacing:-0.3px;
        line-height:1.2;
      ">Under Maintenance</h1>

      <!-- sub label -->
      <div style="
        display:inline-flex;align-items:center;gap:6px;
        background:rgba(59,155,123,0.12);
        border:1px solid rgba(59,155,123,0.25);
        border-radius:99px;padding:3px 12px;margin-bottom:20px;
      ">
        <span style="width:6px;height:6px;border-radius:50%;background:#3b9b7b;display:inline-block;
          animation:__maint_pulse__ 1.5s ease-in-out infinite;"></span>
        <span style="font-size:11px;font-weight:600;color:#3b9b7b;letter-spacing:0.5px;text-transform:uppercase;">
          In Progress
        </span>
      </div>

      <!-- divider -->
      <div style="height:1px;background:rgba(255,255,255,0.07);margin:0 0 20px;"></div>

      <!-- description -->
      <p style="
        margin:0 0 28px;
        font-size:14.5px;
        line-height:1.65;
        color:rgba(255,255,255,0.65);
        word-break:break-word;
        overflow-wrap:anywhere;
        white-space:pre-wrap;
        max-width:100%;
      ">${safeDesc}</p>

      <!-- animated dots row -->
      <div style="display:flex;align-items:center;justify-content:center;gap:16px;">
        <span style="font-size:12px;color:rgba(255,255,255,0.3);letter-spacing:0.3px;">We'll be back soon</span>
        <div style="display:flex;gap:5px;align-items:center;">
          <span class="__maint_dot_1__" style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#3b9b7b;"></span>
          <span class="__maint_dot_2__" style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#3b9b7b;"></span>
          <span class="__maint_dot_3__" style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#3b9b7b;"></span>
        </div>
      </div>

      <!-- footer brand -->
      <div style="margin-top:28px;padding-top:18px;border-top:1px solid rgba(255,255,255,0.06);">
        <span style="font-size:12px;color:rgba(255,255,255,0.2);font-weight:500;letter-spacing:0.2px;">
          — Prolifier Team
        </span>
      </div>
    </div>
  `;
}

// ── MaintenanceOverlay ────────────────────────────────────────────────────────

export function MaintenanceOverlay() {
  const { user, loading, profileSyncing } = useUser();
  const [maint, setMaint] = useState<MaintenanceState | null>(null);
  // Bumped by the MutationObserver whenever the overlay element is removed from DOM
  const [guard, setGuard] = useState(0);
  const overlayElRef = useRef<HTMLDivElement | null>(null);

  // ── Fetch + realtime ──────────────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;

    supabase
      .from("site_settings")
      .select("value")
      .eq("key", "maintenance")
      .single()
      .then(({ data }) => {
        if (mounted && data) setMaint(data.value as MaintenanceState);
      });

    const channel = supabase
      .channel("__maint_realtime__")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "site_settings", filter: "key=eq.maintenance" },
        (payload) => {
          const row = (payload.new as any);
          if (row?.value) setMaint(row.value as MaintenanceState);
        }
      )
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(channel);
    };
  }, []);

  const isAdmin  = ["admin", "moderator"].includes(user.role);
  const showOverlay = !loading && !profileSyncing && !!maint?.enabled && !isAdmin;

  // ── Inject global keyframe styles once ───────────────────────────────────
  useEffect(() => {
    if (showOverlay) injectGlobalStyles();
  }, [showOverlay]);

  // ── DOM tamper protection ─────────────────────────────────────────────────
  // MutationObserver: if the overlay div or the style tag is removed from the
  // DOM (e.g. via DevTools), bump `guard` to force a React re-render which
  // re-creates the portal and re-injects the styles.
  useEffect(() => {
    if (!showOverlay) return;

    let observer: MutationObserver | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const checkIntegrity = () => {
      const overlayMissing = !document.getElementById(OVERLAY_ID);
      const styleMissing   = !document.getElementById(STYLE_ID);
      if (overlayMissing || styleMissing) {
        if (styleMissing) injectGlobalStyles();
        setGuard(g => g + 1);
      }
    };

    // Observer covers removal via DevTools element tree
    observer = new MutationObserver(checkIntegrity);
    observer.observe(document.documentElement, { childList: true, subtree: true });

    // Interval is a fallback if the observer itself is disconnected from the console
    intervalId = setInterval(checkIntegrity, 500);

    return () => {
      observer?.disconnect();
      if (intervalId !== null) clearInterval(intervalId);
    };
  }, [showOverlay]);

  // ── Prevent body scroll/interaction while overlay is active ──────────────
  useEffect(() => {
    if (showOverlay) {
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
    } else {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
    }
    return () => {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
    };
  }, [showOverlay]);

  if (!showOverlay) return null;

  // Use a plain <div> portal instead of React-managed children so the inner
  // content is pure HTML — harder to trace/remove via React DevTools.
  return createPortal(
    <div
      key={guard}
      id={OVERLAY_ID}
      ref={overlayElRef}
      dangerouslySetInnerHTML={{ __html: buildOverlayHTML(maint!.description) }}
    />,
    document.body
  );
}
