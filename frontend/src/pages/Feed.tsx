import { useState, useRef, useEffect, useCallback, memo, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, DropdownMenuLabel
} from "@/components/ui/dropdown-menu";
import {
  Heart, MessageCircle, MapPin, Search, Plus, Send, MoreHorizontal,
  Trash2, Edit3, Bookmark, Share2, Flag, EyeOff,
  X, Check, BookmarkCheck, ImageIcon, Link2, Video as VideoIcon, ZoomIn, Maximize2,
  SlidersHorizontal, ChevronLeft, ChevronRight, Loader2,
} from "lucide-react";
import Layout from "@/components/Layout";
import { toast } from "@/hooks/use-toast";
import { useUser } from "@/context/UserContext";
import { useUploadQueue } from "@/context/UploadQueueContext";
import { supabase } from "@/lib/supabase";
import { checkContent, parseModerationError } from "@/security/moderation";
import { createNotification } from "@/api/notifications";
import { logger } from "@/lib/logger";
import VideoPlayer from "@/components/VideoPlayer";
import {
  getFeed, recordImpressions,
  createPost, updatePost, deletePost,
  likePost, unlikePost,
  savePost, unsavePost,
  getComments, addComment, deleteComment,
} from "@/api/posts";
import { uploadPostImage, uploadVideo } from "@/api/uploads";
import { createReport } from "@/api/reports";
import { sendMessage } from "@/api/messages";
import { apiGet, isAbortError } from "@/api/client";
import { searchUsers } from "@/api/users";

// ── Types ──────────────────────────────────────────────────────────────────
type Comment = { id: string; user_id: string; author: string; username?: string; avatar: string; avatarUrl?: string; color: string; text: string; time: string; parentId?: string | null; role?: string; };
type MentionUser = { id: string; name: string; username?: string; color: string; avatarUrl?: string };
type Post = {
  id: string; user_id: string; author: string; avatar: string; avatarUrl?: string; avatarColor: string; location: string;
  authorDeleted?: boolean; authorRole?: string;
  tag: string; time: string; createdAt: string; content: string; images: string[]; video?: string; likes: number; commentCount: number; isOwn: boolean;
  comments: Comment[];
};

// ── Constants ──────────────────────────────────────────────────────────────
const AVATAR_COLORS = ["bg-primary","bg-accent","bg-emerald-600","bg-violet-600","bg-sky-500","bg-rose-500","bg-amber-500","bg-teal-600"];
const POST_TAGS = ["General","Launch","Progress","Question","Idea","Milestone","Feedback","Story","Resource"];
const REPORT_REASONS = [
  "Spam or misleading","Hate speech or discrimination","Harassment or bullying",
  "False information","Intellectual property violation","Inappropriate content","Other",
];
const SHARE_PLATFORMS = [
  {
    name: "WhatsApp", color: "#25D366",
    url: (link: string) => `https://wa.me/?text=${encodeURIComponent(link)}`,
    icon: () => (<svg viewBox="0 0 24 24" className="h-6 w-6" fill="white"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>),
  },
  {
    name: "Twitter / X", color: "#000000",
    url: (link: string) => `https://twitter.com/intent/tweet?url=${encodeURIComponent(link)}`,
    icon: () => (<svg viewBox="0 0 24 24" className="h-5 w-5" fill="white"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.746l7.73-8.835L1.254 2.25H8.08l4.253 5.622zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>),
  },
  {
    name: "Instagram", color: "linear-gradient(135deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)",
    url: () => "https://instagram.com",
    icon: () => (<svg viewBox="0 0 24 24" className="h-6 w-6" fill="white"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>),
  },
  {
    name: "Facebook", color: "#1877F2",
    url: (link: string) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`,
    icon: () => (<svg viewBox="0 0 24 24" className="h-6 w-6" fill="white"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>),
  },
  {
    name: "LinkedIn", color: "#0A66C2",
    url: (link: string) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`,
    icon: () => (<svg viewBox="0 0 24 24" className="h-6 w-6" fill="white"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg>),
  },
  {
    name: "Telegram", color: "#2CA5E0",
    url: (link: string) => `https://t.me/share/url?url=${encodeURIComponent(link)}`,
    icon: () => (<svg viewBox="0 0 24 24" className="h-6 w-6" fill="white"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>),
  },
];

// ── Helpers ────────────────────────────────────────────────────────────────
function Avatar({ initials, color, url, size = "md" }: { initials: string; color: string; url?: string; size?: "sm"|"md"|"lg" }) {
  const sz = size==="sm" ? "h-7 w-7 text-xs" : size==="lg" ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm";
  if (url) return <div className={`${sz} rounded-full overflow-hidden shrink-0`}><img src={url} alt={initials} loading="lazy" className="w-full h-full object-cover" /></div>;
  return <div className={`${sz} ${color} rounded-full flex items-center justify-center text-white font-semibold shrink-0`}>{initials}</div>;
}

function timeAgo(date: string) {
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(date).toLocaleDateString();
}

function getStoragePath(url: string): string | null {
  try {
    const match = url.match(/\/storage\/v1\/object\/public\/posts\/(.+)/);
    return match ? match[1] : null;
  } catch { return null; }
}

// Storage cleanup is handled server-side by deletePost / deleteCollab API
async function deleteFromStorage(_url: string) {}

// Module-level cache — shared across all SmartVideo instances.
// Same URL is never fetched twice even if the component remounts (e.g. feed scroll).
const videoMetaCache = new Map<string, { hls_url?: string; thumbnail_url?: string } | null>();

// ── Smart Video — HLS-aware, falls back to native MP4 ────────────────────────
function SmartVideo({ src, className }: { src: string; className?: string }) {
  const [portrait, setPortrait] = useState(false);
  const [hlsSrc, setHlsSrc] = useState<string | null>(null);
  const [poster, setPoster] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const handleFullscreen = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.requestFullscreen) v.requestFullscreen();
    else if ((v as any).webkitRequestFullscreen) (v as any).webkitRequestFullscreen();
  };

  // Look up processed HLS from videos table (lazy, non-blocking)
  useEffect(() => {
    if (!src) return;
    // Return cached result immediately — avoids one API call per mount
    if (videoMetaCache.has(src)) {
      const cached = videoMetaCache.get(src);
      if (cached?.hls_url) setHlsSrc(cached.hls_url);
      if (cached?.thumbnail_url) setPoster(cached.thumbnail_url);
      return;
    }
    let mounted = true;
    (async () => {
      const data = await apiGet<any>(`/api/uploads/video/by-url?fallback_url=${encodeURIComponent(src)}`).catch(() => null);
      videoMetaCache.set(src, data);
      if (!mounted) return;
      if (data?.hls_url) setHlsSrc(data.hls_url);
      if (data?.thumbnail_url) setPoster(data.thumbnail_url);
    })();
    return () => { mounted = false; };
  }, [src]);

  if (hlsSrc) {
    return (
      <div className={portrait ? "flex justify-center" : ""}>
        <div className={`relative group ${portrait ? "inline-block" : "w-full"}`}>
          <VideoPlayer
            hlsSrc={hlsSrc}
            fallbackSrc={src}
            poster={poster}
            onPortrait={setPortrait}
            videoRef={videoRef}
            className={`rounded-xl ${portrait ? "max-h-[70vh] w-auto max-w-full" : "w-full max-h-72"} ${className ?? ""}`}
          />
          <button
            onClick={handleFullscreen}
            className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/50 hover:bg-black/75 flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity z-10"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={portrait ? "flex justify-center" : ""}>
      <div className={`relative group ${portrait ? "inline-block" : "w-full"}`}>
        <video
          ref={videoRef}
          src={src}
          poster={poster ?? undefined}
          controls
          disablePictureInPicture
          controlsList="nodownload nopictureinpicture noplaybackrate"
          className={`rounded-xl ${portrait ? "max-h-[70vh] w-auto max-w-full" : "w-full max-h-72"} ${className ?? ""}`}
          style={{ backgroundColor: "#000" }}
          onLoadedMetadata={e => {
            const v = e.currentTarget;
            setPortrait(v.videoHeight > v.videoWidth);
          }}
        />
        <button
          onClick={handleFullscreen}
          className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/50 hover:bg-black/75 flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity z-10"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

// ── Smart Image — auto portrait/landscape sizing with optional zoom overlay ─
function SmartImage({ src, alt, onClick }: { src: string; alt: string; onClick?: () => void }) {
  const [portrait, setPortrait] = useState(false);
  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const i = e.currentTarget;
    setPortrait(i.naturalHeight > i.naturalWidth);
  };
  const overlay = onClick ? (
    <div className="absolute inset-0 rounded-xl bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
      <ZoomIn className="h-8 w-8 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow-lg" />
    </div>
  ) : null;
  if (portrait) {
    return (
      <div className={`flex justify-center ${onClick ? "cursor-pointer" : ""}`} onClick={onClick}>
        <div className="relative group">
          <img src={src} alt={alt} loading="lazy" className="max-h-[70vh] w-auto max-w-full rounded-xl block" onLoad={handleLoad} />
          {overlay}
        </div>
      </div>
    );
  }
  return (
    <div className={`relative group ${onClick ? "cursor-pointer" : ""}`} onClick={onClick}>
      <img src={src} alt={alt} loading="lazy" className="w-full rounded-xl block" onLoad={handleLoad} />
      {overlay}
    </div>
  );
}

// ── Preview Image — for create/edit forms with remove button ───────────────
function PreviewImage({ src, alt, onRemove }: { src: string; alt: string; onRemove: () => void }) {
  const [portrait, setPortrait] = useState(false);
  return (
    <div className={`relative rounded-xl overflow-hidden ${portrait ? "flex justify-center bg-muted/40" : ""}`}>
      <img
        src={src}
        alt={alt}
        className={portrait ? "max-h-64 w-auto max-w-full rounded-xl block" : "w-full rounded-xl block"}
        onLoad={e => { const i = e.currentTarget; setPortrait(i.naturalHeight > i.naturalWidth); }}
      />
      <button
        onClick={onRemove}
        className="absolute top-2 right-2 h-7 w-7 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70 z-10"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ── Image Lightbox ─────────────────────────────────────────────────────────
function ImageLightbox({ images, startIndex, onClose }: { images: string[]; startIndex?: number; onClose: () => void }) {
  const [current, setCurrent] = useState(startIndex ?? 0);
  const prev = () => setCurrent(i => (i - 1 + images.length) % images.length);
  const next = () => setCurrent(i => (i + 1) % images.length);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
      if (e.key === "ArrowLeft" && images.length > 1) prev();
      if (e.key === "ArrowRight" && images.length > 1) next();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [images.length]);
  // Push history on mount so hardware back closes the lightbox instead of navigating away
  useEffect(() => {
    window.history.pushState({ prf_lightbox: true }, "", window.location.href);
    const onPop = () => onCloseRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm p-4 animate-in fade-in duration-150"
      onClick={onClose}>
      <button onClick={onClose}
        className="absolute top-4 right-4 h-9 w-9 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20 transition-colors z-10">
        <X className="h-5 w-5" />
      </button>
      {images.length > 1 && (
        <>
          <button onClick={e => { e.stopPropagation(); prev(); }}
            className="absolute left-4 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center text-white hover:bg-black/80 transition-colors z-10">
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button onClick={e => { e.stopPropagation(); next(); }}
            className="absolute right-4 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center text-white hover:bg-black/80 transition-colors z-10">
            <ChevronRight className="h-6 w-6" />
          </button>
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
            {images.map((_, i) => (
              <button key={i} onClick={e => { e.stopPropagation(); setCurrent(i); }}
                className={`h-1.5 rounded-full transition-all ${i === current ? "w-5 bg-white" : "w-1.5 bg-white/40"}`} />
            ))}
          </div>
        </>
      )}
      <img
        src={images[current]} alt="Full size"
        className="max-w-full max-h-[90vh] rounded-xl object-contain"
        onClick={e => e.stopPropagation()}
      />
    </div>
  );
}

// ── Image ratio system ─────────────────────────────────────────────────────
type ImgRatio = "square" | "portrait" | "landscape";

function classifyRatio(w: number, h: number): ImgRatio {
  const r = w / h;
  if (r >= 1.3) return "landscape";  // wider than ~4:3
  if (r <= 0.9) return "portrait";   // taller than ~9:10
  return "square";
}

const RATIO_STYLE: Record<ImgRatio, string> = {
  portrait:  "4/5",
  square:    "1/1",
  landscape: "16/9",
};

// Detect image dimensions off-DOM via new Image() — works regardless of lazy/visibility
function useImageRatio(src: string): ImgRatio | null {
  const [ratio, setRatio] = useState<ImgRatio | null>(null);
  useEffect(() => {
    if (!src) return;
    const img = new Image();
    img.onload = () => setRatio(classifyRatio(img.naturalWidth, img.naturalHeight));
    img.src = src;
  }, [src]);
  return ratio;
}

// FeedImage — single image, detects own ratio, blurred bg for landscape
function FeedImage({ src, alt, onClick }: { src: string; alt: string; onClick?: () => void }) {
  const ratio = useImageRatio(src);
  const [loaded, setLoaded] = useState(false);
  // Default to portrait skeleton until ratio is known
  const displayRatio = ratio ?? "portrait";

  return (
    <div
      className="relative w-full rounded-xl overflow-hidden bg-muted cursor-pointer select-none"
      style={{ aspectRatio: RATIO_STYLE[displayRatio] }}
      onClick={onClick}
    >
      {/* Blurred background for landscape — fills letterbox bars */}
      {ratio === "landscape" && loaded && (
        <img src={src} aria-hidden
          className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-50 pointer-events-none" />
      )}
      {/* Skeleton */}
      {!loaded && <div className="absolute inset-0 bg-muted animate-pulse" />}
      {/* Main image */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        className={`relative w-full h-full object-cover transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}
      />
      {/* Zoom hint */}
      {onClick && loaded && (
        <div className="absolute inset-0 bg-black/0 hover:bg-black/15 transition-colors flex items-center justify-center group pointer-events-none">
          <ZoomIn className="h-7 w-7 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow-lg" />
        </div>
      )}
    </div>
  );
}

// ── Adaptive Image Grid ────────────────────────────────────────────────────
// Detects actual image aspect ratios and adapts the container shape +
// column proportions so every image stays properly visible without aggressive
// center-cropping. Inspired by LinkedIn's mosaic layout.
//
// 2 images → proportional side-by-side; container aspect = sum of aspects (capped)
// 3 images → main left + 2 stacked right; column widths and container height adapt
// 4+ images → 2×2 grid; container height driven by first row's aspects
function ImageCarousel({ images, onClickIndex }: { images: string[]; onClickIndex: (i: number) => void }) {
  // aspect = naturalWidth / naturalHeight for each image (keyed by index)
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const imagesKey = images.slice(0, 4).join("|");

  useEffect(() => {
    images.slice(0, 4).forEach((src, i) => {
      const img = new Image();
      img.onload = () => setAspects(prev => ({ ...prev, [i]: img.naturalWidth / img.naturalHeight }));
      img.src = src;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagesKey]);

  if (images.length === 0) return null;
  if (images.length === 1) return <FeedImage src={images[0]} alt="post image" onClick={() => onClickIndex(0)} />;

  const get = (i: number) => aspects[i] ?? 1; // default 1:1 while loading
  const shown = images.slice(0, 4);
  const extra = images.length - 4;

  const cell = (src: string, idx: number, cls = "") => (
    <div key={idx} className={`relative overflow-hidden bg-muted cursor-pointer group ${cls}`} onClick={() => onClickIndex(idx)}>
      <img src={src} alt={`photo ${idx + 1}`} className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]" loading="lazy" />
      {idx === 3 && extra > 0 && (
        <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
          <span className="text-white text-xl font-bold">+{extra}</span>
        </div>
      )}
    </div>
  );

  if (images.length === 2) {
    const a0 = get(0), a1 = get(1);
    const total = a0 + a1;
    // Container spans both images at their natural aspect — capped to avoid extreme widths
    const containerAspect = Math.min(Math.max(total, 0.8), 2.5);
    const col0 = ((a0 / total) * 100).toFixed(2);
    const col1 = ((a1 / total) * 100).toFixed(2);
    return (
      <div className="grid gap-0.5 rounded-xl overflow-hidden"
           style={{ gridTemplateColumns: `${col0}% ${col1}%`, aspectRatio: containerAspect }}>
        {cell(images[0], 0)}
        {cell(images[1], 1)}
      </div>
    );
  }

  if (images.length === 3) {
    const a0 = get(0);
    // Right column has 2 stacked images; its effective aspect = wider of the two / 2
    const rightEffective = Math.max(get(1), get(2)) / 2;
    const total = a0 + rightEffective;
    const containerAspect = Math.min(Math.max(total, 1.0), 2.2);
    // Cap left column so neither side becomes a sliver
    const rawLeftPct = (a0 / total) * 100;
    const leftPct = Math.min(Math.max(rawLeftPct, 32), 68);
    const rightPct = 100 - leftPct;
    return (
      <div className="grid gap-0.5 rounded-xl overflow-hidden"
           style={{ gridTemplateColumns: `${leftPct.toFixed(2)}% ${rightPct.toFixed(2)}%`, aspectRatio: containerAspect }}>
        {cell(images[0], 0, "row-span-2")}
        {cell(images[1], 1)}
        {cell(images[2], 2)}
      </div>
    );
  }

  // 4+ images: reuse the exact 3-image mosaic layout.
  // Show images[0], [1], [2] — put "+N" overlay on the 3rd slot.
  const hiddenCount = images.length - 3;
  const a0 = get(0);
  const rightEffective = Math.max(get(1), get(2)) / 2;
  const total = a0 + rightEffective;
  const containerAspect = Math.min(Math.max(total, 1.0), 2.2);
  const rawLeftPct = (a0 / total) * 100;
  const leftPct = Math.min(Math.max(rawLeftPct, 32), 68);
  const rightPct = 100 - leftPct;
  return (
    <div className="grid gap-0.5 rounded-xl overflow-hidden"
         style={{ gridTemplateColumns: `${leftPct.toFixed(2)}% ${rightPct.toFixed(2)}%`, aspectRatio: containerAspect }}>
      {cell(images[0], 0, "row-span-2")}
      {cell(images[1], 1)}
      <div key={2} className="relative overflow-hidden bg-muted cursor-pointer group" onClick={() => onClickIndex(2)}>
        <img src={images[2]} alt="photo 3" className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]" loading="lazy" />
        <div className="absolute inset-0 bg-black/50 flex items-center justify-center pointer-events-none">
          <span className="text-white text-xl font-bold">+{hiddenCount}</span>
        </div>
      </div>
    </div>
  );
}

// ── Media Upload Bar ───────────────────────────────────────────────────────
function MediaUploadBar({ images, onAddImage, onRemoveImage, onVideo, onUploadingChange, hasVideo, userId, onImageFile, onVideoFile, deferred }: {
  images: string[];
  onAddImage: (url: string) => void;
  onRemoveImage: (i: number) => void;
  onVideo: (url: string) => void;
  onUploadingChange?: (uploading: boolean) => void;
  hasVideo?: boolean;
  userId: string;
  onImageFile?: (f: File) => void;
  onVideoFile?: (f: File) => void;
  deferred?: boolean;
}) {
  const imgRef = useRef<HTMLInputElement>(null);
  const vidRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadLabel, setUploadLabel] = useState("");

  const canAddMore = images.length < 4;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>, cb: (url: string) => void, type: "image" | "video") => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    if (deferred) {
      // Instant preview — actual upload happens when user clicks Post
      const blobUrl = URL.createObjectURL(file);
      cb(blobUrl);
      if (type === "image") onImageFile?.(file);
      else onVideoFile?.(file);
      return;
    }

    setUploading(true);
    onUploadingChange?.(true);

    if (type === "video") {
      try {
        setUploadLabel("Uploading…  0%");
        const result = await uploadVideo(file, "feed", (pct) => setUploadLabel(`Uploading… ${pct}%`));
        setUploadLabel("Video ready ✓"); setTimeout(() => setUploadLabel(""), 2000);
        cb(result.fallbackUrl);
      } catch (err: any) {
        toast({ title: err.message || "Video upload failed.", variant: "destructive" });
        setUploadLabel("");
      } finally {
        setUploading(false); onUploadingChange?.(false);
      }
      return;
    }

    try {
      setUploadLabel("Uploading…  0%");
      const result = await uploadPostImage(file, "feed", (pct) => setUploadLabel(`Uploading… ${pct}%`));
      cb(result.url);
      setUploadLabel("Photo uploaded ✓"); setTimeout(() => setUploadLabel(""), 2000);
    } catch (err: any) {
      toast({ title: err.message || "Upload failed, try again.", variant: "destructive" });
      setUploadLabel("");
    } finally {
      setUploading(false); onUploadingChange?.(false);
    }
  };

  return (
    <div className="space-y-2">
      {images.length > 0 && (
        <div className={`grid gap-2 ${images.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
          {images.map((url, i) => (
            <div key={i} className="relative rounded-xl overflow-hidden bg-muted" style={{ height: 112 }}>
              <img src={url} alt={`photo ${i + 1}`} className="w-full h-full object-cover" />
              <button
                onClick={() => onRemoveImage(i)}
                className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 z-10"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          {canAddMore && !hasVideo && (
            <button
              type="button"
              onClick={() => imgRef.current?.click()}
              disabled={uploading}
              style={{ height: 112 }}
              className="rounded-xl border-2 border-dashed border-border hover:border-primary flex flex-col items-center justify-center gap-1 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
            >
              <ImageIcon className="h-5 w-5" />
              <span className="text-xs">Add photo</span>
            </button>
          )}
        </div>
      )}
      {images.length === 0 && (
        <div className="flex gap-2">
          <input ref={imgRef} type="file" accept="image/*" className="hidden" onChange={e => handleFile(e, onAddImage, "image")} />
          <input ref={vidRef} type="file" accept="video/mp4,video/quicktime,.mp4,.mov" className="hidden" onChange={e => handleFile(e, onVideo, "video")} />
          <button type="button" onClick={() => imgRef.current?.click()} disabled={uploading || hasVideo}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground border border-dashed border-border hover:border-primary rounded-lg px-3 py-2 transition-colors flex-1 justify-center disabled:opacity-50">
            <ImageIcon className="h-4 w-4" /> Photo
          </button>
          <button type="button" onClick={() => vidRef.current?.click()} disabled={uploading || images.length > 0}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground border border-dashed border-border hover:border-primary rounded-lg px-3 py-2 transition-colors flex-1 justify-center disabled:opacity-50">
            <VideoIcon className="h-4 w-4" /> Video
          </button>
        </div>
      )}
      {images.length > 0 && (
        <input ref={imgRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => handleFile(e, onAddImage, "image")} />
      )}
      {uploading && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground px-1">
          <div className="h-3 w-3 rounded-full border-2 border-primary border-t-transparent animate-spin shrink-0" />
          {uploadLabel}
        </div>
      )}
      {!uploading && uploadLabel && (
        <p className="text-xs text-emerald-600 px-1">{uploadLabel}</p>
      )}
    </div>
  );
}

// ── Share Sheet ────────────────────────────────────────────────────────────
function ShareDialog({ onClose, link, content }: {
  onClose: () => void;
  link: string;
  content?: { text: string; authorName: string; type: "post"; postId?: string; imageUrl?: string };
}) {
  const { user } = useUser();
  const [connections, setConnections] = useState<{ id: string; name: string; avatar: string; avatarUrl?: string; color: string }[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [connSearch, setConnSearch] = useState("");
  const [loadingConns, setLoadingConns] = useState(true);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!user.id) return;
    (async () => {
      try {
        const profiles = await apiGet<any[]>("/api/connections/suggestions");
        const all = (profiles || []).map((p: any) => ({
          id: p.id,
          name: p.name || "Unknown",
          avatar: p.avatar || "?",
          avatarUrl: p.avatar_url || undefined,
          color: p.color || "bg-primary",
        }));
        setConnections(all);
      } catch {
        setConnections([]);
      } finally {
        setLoadingConns(false);
      }
    })();
  }, [user.id]);

  const toggleConn = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const handleSendToConnections = async () => {
    if (!selected.size || !user.id || sending || !content) return;
    setSending(true);
    const payload = JSON.stringify({
      type: content.type,
      id: content.postId || null,
      author: content.authorName,
      caption: content.text,
      image: content.imageUrl || null,
    });
    const chatIds = [...selected].map(receiverId => {
      const sorted = [user.id, receiverId].sort();
      return `${sorted[0]}_${sorted[1]}`;
    });
    await Promise.all(chatIds.map((chatId, i) =>
      sendMessage(payload, chatId, { mediaType: "shared_post" })
    ));
    toast({ title: `Sent to ${selected.size} connection${selected.size > 1 ? "s" : ""} ✓` });
    setSending(false);
    onClose();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // Fallback for browsers that block clipboard API
      const el = document.createElement("textarea");
      el.value = link;
      el.style.cssText = "position:fixed;opacity:0;top:0;left:0";
      document.body.appendChild(el);
      el.focus();
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
    toast({ title: "Link copied! 🔗" });
    onClose();
  };

  const filteredConns = connections.filter(c => c.name.toLowerCase().includes(connSearch.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center animate-in fade-in duration-150">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-sm bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl border border-border animate-in slide-in-from-bottom-4 duration-200 flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
          <div>
            <h3 className="font-semibold text-foreground">Share</h3>
            <p className="text-xs text-muted-foreground mt-0.5">Choose where to share</p>
          </div>
          <button onClick={onClose} className="h-7 w-7 rounded-full bg-muted flex items-center justify-center hover:bg-secondary transition-colors">
            <X className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>
        <div className="overflow-y-auto flex-1">
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {SHARE_PLATFORMS.map((p) => {
                const IconComp = p.icon;
                return (
                  <a key={p.name} href={p.url(link)} target="_blank" rel="noreferrer" onClick={onClose}
                    className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-muted transition-colors cursor-pointer">
                    <div className="h-11 w-11 rounded-2xl flex items-center justify-center shadow-sm shrink-0"
                      style={{ background: p.color }}>
                      <IconComp />
                    </div>
                    <span className="text-[11px] text-muted-foreground text-center leading-tight">{p.name}</span>
                  </a>
                );
              })}
            </div>
            <button onClick={copyLink}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-muted hover:bg-secondary transition-colors">
              <div className="h-9 w-9 rounded-xl bg-background border border-border flex items-center justify-center shrink-0">
                <Link2 className="h-4 w-4 text-foreground" />
              </div>
              <div className="text-left min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">Copy link</p>
                <p className="text-xs text-muted-foreground truncate">{link}</p>
              </div>
            </button>
          </div>
          {content && (
            <>
              <div className="border-t border-border mx-4" />
              <div className="px-4 pt-3 pb-1">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Send to connections</p>
                {selected.size > 0 && <p className="text-xs text-primary mt-0.5">{selected.size} selected</p>}
              </div>
              <div className="px-4 pb-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    value={connSearch}
                    onChange={e => setConnSearch(e.target.value)}
                    placeholder="Search connections…"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-muted rounded-lg outline-none placeholder:text-muted-foreground"
                  />
                </div>
              </div>
              <div className="pb-2">
                {loadingConns ? (
                  <div className="flex items-center justify-center py-6">
                    <div className="h-5 w-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                  </div>
                ) : filteredConns.length === 0 ? (
                  <div className="text-center py-6 text-muted-foreground text-sm">
                    {connections.length === 0 ? "No connections yet — connect with people on Discover!" : "No results"}
                  </div>
                ) : (
                  filteredConns.map(c => {
                    const isSel = selected.has(c.id);
                    return (
                      <button
                        key={c.id}
                        onClick={() => toggleConn(c.id)}
                        className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-muted/60 transition-colors ${isSel ? "bg-primary/5" : ""}`}
                      >
                        <div className={`h-10 w-10 rounded-full flex items-center justify-center text-white font-semibold shrink-0 overflow-hidden ${c.avatarUrl ? "" : c.color}`}>
                          {c.avatarUrl ? <img src={c.avatarUrl} alt={c.name} className="w-full h-full object-cover" /> : c.avatar}
                        </div>
                        <span className="flex-1 text-left text-sm font-medium text-foreground">{c.name}</span>
                        <div className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${isSel ? "bg-primary border-primary" : "border-border"}`}>
                          {isSel && <Check className="h-3 w-3 text-primary-foreground" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
              <div className="px-4 pb-4">
                <Button className="w-full gap-2" disabled={!selected.size || sending} onClick={handleSendToConnections}>
                  {sending
                    ? <div className="h-4 w-4 rounded-full border-2 border-primary-foreground border-t-transparent animate-spin" />
                    : <Send className="h-4 w-4" />}
                  {sending ? "Sending…" : `Send${selected.size > 0 ? ` (${selected.size})` : ""}`}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Report Dialog ──────────────────────────────────────────────────────────
function ReportDialog({ open, onClose, target, targetType, targetId }: {
  open: boolean; onClose: () => void; target: string;
  targetType: "post" | "comment"; targetId: string;
}) {
  const { user } = useUser();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!reason) return;
    setSubmitting(true);
    try {
      await createReport({
        targetId,
        targetType,
        reason,
        details: details.trim() || undefined,
      });
    } catch { /* non-fatal — still show success */ }
    setSubmitting(false);
    setSubmitted(true);
  };

  const close = () => { onClose(); setTimeout(() => { setReason(""); setDetails(""); setSubmitted(false); }, 300); };
  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{submitted ? "Report submitted" : `Report ${target}`}</DialogTitle>
          {!submitted && <DialogDescription>Help us understand what's wrong. Your report is anonymous.</DialogDescription>}
        </DialogHeader>
        {submitted ? (
          <div className="py-6 text-center space-y-3">
            <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mx-auto">
              <Check className="h-7 w-7 text-primary" />
            </div>
            <p className="text-sm text-foreground font-medium">Thanks for letting us know</p>
            <p className="text-xs text-muted-foreground leading-relaxed">We review all reports carefully. If this content violates our guidelines we'll take action within 24 hours.</p>
            <Button className="w-full mt-2" onClick={close}>Done</Button>
          </div>
        ) : (
          <>
            <div className="space-y-2 py-2">
              {REPORT_REASONS.map((r) => (
                <button key={r} onClick={() => setReason(r)}
                  className={`w-full text-left px-4 py-3 rounded-xl text-sm transition-colors border ${reason === r ? "border-primary bg-primary/5 text-foreground font-medium" : "border-transparent hover:bg-muted text-foreground"}`}>
                  {r}
                </button>
              ))}
              {reason && <Textarea value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Add more details (optional)" rows={2} className="mt-2 text-sm" />}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={close}>Cancel</Button>
              <Button onClick={submit} disabled={!reason || submitting} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">
                {submitting ? "Submitting…" : "Submit report"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Comment helpers (module-level — stable across renders) ────────────────
function renderMentionText(txt: string) {
  const parts = txt.split(/(@[^ \t\n\r\f\v]+)/g);
  return parts.map((part, i) =>
    part.startsWith("@")
      ? <span key={i} className="text-primary font-medium mr-0.5">{part.replace(/\u00A0/g, " ")}</span>
      : <span key={i}>{part}</span>
  );
}

// Memo: only re-renders when the comment itself, edit state, or callbacks change.
// Critically, it does NOT re-render when the user types in the new-comment input.
const CommentItem = memo(function CommentItem({ c, isReply, isEditing, editText, currentUserId, postUserId, postId, onStartEdit, onSubmitEdit, onCancelEdit, onEditTextChange, onDelete, onReport, onReply, onNavigate }: {
  c: Comment; isReply: boolean; isEditing: boolean; editText: string;
  currentUserId: string; postUserId: string; postId: string;
  onStartEdit: (c: Comment) => void; onSubmitEdit: () => void; onCancelEdit: () => void; onEditTextChange: (v: string) => void;
  onDelete: (cId: string, pId: string) => void; onReport: (cId: string) => void; onReply: (c: Comment) => void;
  onNavigate: (path: string) => void;
}) {
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (isEditing) setTimeout(() => editInputRef.current?.focus(), 50); }, [isEditing]);

  return (
    <div className={`flex gap-3 ${isReply ? "ml-8 mt-2.5" : ""}`}>
      <Avatar initials={c.avatar} color={c.color || AVATAR_COLORS[0]} url={c.avatarUrl} size="sm" />
      <div className="flex-1 min-w-0">
        {isEditing ? (
          <div className="bg-secondary rounded-xl px-3 py-2.5">
            <textarea ref={editInputRef} value={editText} onChange={e => onEditTextChange(e.target.value)}
              className="w-full text-sm bg-transparent resize-none outline-none leading-relaxed" rows={2}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSubmitEdit(); } if (e.key === "Escape") onCancelEdit(); }} />
            <div className="flex gap-3 mt-1.5">
              <button onClick={onSubmitEdit} className="text-xs text-primary font-semibold hover:opacity-80">Save</button>
              <button onClick={onCancelEdit} className="text-xs text-muted-foreground hover:text-foreground">Cancel</button>
            </div>
          </div>
        ) : (
          <div className={`bg-secondary rounded-xl px-3 py-2.5 ${isReply ? "border-l-2 border-primary/30" : ""}`}>
            <div className="flex items-center gap-2 mb-1">
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold text-foreground ${c.user_id !== currentUserId ? "cursor-pointer hover:underline" : ""}`}
                onClick={() => c.user_id === currentUserId ? onNavigate("/profile") : onNavigate(`/profile/${c.user_id}`)}
              >
                {c.author}
                {c.role === "admin" && (
                  <span title="Verified" className="shrink-0 h-3.5 w-3.5 rounded-full bg-blue-500 inline-flex items-center justify-center">
                    <Check className="h-2 w-2 text-white stroke-[3]" />
                  </span>
                )}
              </span>
              <span className="text-xs text-muted-foreground">{c.time}</span>
            </div>
            <p className="text-sm text-foreground leading-relaxed">{renderMentionText(c.text)}</p>
          </div>
        )}
        {!isEditing && (
          <div className="flex items-center gap-3 mt-1 ml-1">
            {c.user_id === currentUserId ? (
              <>
                <button onClick={() => onStartEdit(c)} className="text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors">Edit</button>
                <button onClick={() => onDelete(c.id, postId)} className="text-[11px] font-medium text-destructive/60 hover:text-destructive transition-colors">Delete</button>
              </>
            ) : (
              <>
                {!isReply && (
                  <button onClick={() => onReply(c)} className="text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors">Reply</button>
                )}
                {postUserId === currentUserId ? (
                  <button onClick={() => onDelete(c.id, postId)} className="text-[11px] font-medium text-destructive/60 hover:text-destructive transition-colors">Delete</button>
                ) : (
                  <button onClick={() => onReport(c.id)} className="text-[11px] font-medium text-muted-foreground/60 hover:text-destructive transition-colors">Report</button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

// ── Comment Sheet ──────────────────────────────────────────────────────────
function CommentSheet({ post, currentUserId, isLoading, connectedUserIds, onClose, onAddComment, onDeleteComment, onEditComment, onReportComment }: {
  post: Post;
  currentUserId: string;
  isLoading?: boolean;
  connectedUserIds?: Set<string>;
  onClose: () => void;
  onAddComment: (postId: string, text: string, parentId?: string | null) => void;
  onDeleteComment: (commentId: string, postId: string) => void;
  onEditComment: (commentId: string, postId: string, text: string) => void;
  onReportComment: (commentId: string) => void;
}) {
  const { user } = useUser();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [replyingTo, setReplyingTo] = useState<{ id: string; author: string; username?: string } | null>(null);
  const [mentionSuggestions, setMentionSuggestions] = useState<MentionUser[]>([]);
  const [mentionStart, setMentionStart] = useState(-1);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionPool, setMentionPool] = useState<MentionUser[]>([]);
  const poolFetchedRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string|null>(null);

  // Fetch profiles of all connected users once — same approach as Groups member list
  useEffect(() => {
    if (poolFetchedRef.current || !connectedUserIds || connectedUserIds.size === 0) return;
    poolFetchedRef.current = true;
    const ids = Array.from(connectedUserIds).filter(id => id !== currentUserId);
    if (ids.length === 0) return;
    (supabase as any)
      .from("profiles")
      .select("id, name, username, color, avatar_url")
      .in("id", ids)
      .then(({ data }: any) => {
        if (data) setMentionPool(data.map((p: any) => ({
          id: p.id,
          name: p.name || "Unknown",
          username: p.username || undefined,
          color: p.color || "bg-primary",
          avatarUrl: p.avatar_url || undefined,
        })));
      });
  }, [connectedUserIds, currentUserId]);
  // Stable ref so submitEdit callback never needs to change
  const editStateRef = useRef({ editingId: null as string | null, editText: "" });
  editStateRef.current = { editingId, editText };
  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 100); }, []);

  // Build threaded structure
  const topLevel = post.comments.filter(c => !c.parentId);
  const repliesMap: Record<string, Comment[]> = {};
  post.comments.forEach(c => {
    if (c.parentId) {
      if (!repliesMap[c.parentId]) repliesMap[c.parentId] = [];
      repliesMap[c.parentId].push(c);
    }
  });

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setText(val);
    const cursor = e.target.selectionStart ?? val.length;
    const before = val.slice(0, cursor);
    // \w* (not \w+) so bare @ immediately shows all commenters
    const atMatch = before.match(/@(\w*)$/);
    if (atMatch) {
      const q = atMatch[1].toLowerCase();
      setMentionStart(cursor - atMatch[0].length);
      setMentionIndex(0);
      setMentionSuggestions(
        (q
          ? mentionPool.filter(m =>
              m.name.toLowerCase().includes(q) || (m.username ?? "").toLowerCase().includes(q)
            )
          : mentionPool
        ).slice(0, 6)
      );
    } else {
      setMentionSuggestions([]);
      setMentionStart(-1);
    }
  };

  const selectMention = (c: MentionUser) => {
    const handle = c.username || c.name;
    const before = text.slice(0, mentionStart);
    const after = text.slice(inputRef.current?.selectionStart ?? text.length);
    const newText = `${before}@${handle} ${after}`;
    setText(newText);
    setMentionSuggestions([]);
    setMentionStart(-1);
    setTimeout(() => {
      inputRef.current?.focus();
      const pos = before.length + handle.length + 2;
      inputRef.current?.setSelectionRange(pos, pos);
    }, 0);
  };

  const submit = () => {
    if (!text.trim()) return;
    onAddComment(post.id, text.trim(), replyingTo?.id ?? null);
    setText("");
    setReplyingTo(null);
    setMentionSuggestions([]);
  };

  // Stable callbacks — don't change on text/mentionSuggestions state changes,
  // so CommentItem memo skips re-render while the user is typing.
  const cbStartReply = useCallback((c: Comment) => {
    const handle = c.username || c.author;
    setReplyingTo({ id: c.id, author: c.author, username: c.username });
    setText(`@${handle} `);
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(9999, 9999); }, 50);
  }, []);

  const cbStartEdit = useCallback((c: Comment) => {
    setEditingId(c.id);
    setEditText(c.text);
  }, []);

  // Reads latest editingId/editText from ref so this callback never needs to change
  const cbSubmitEdit = useCallback(() => {
    const { editingId: eid, editText: et } = editStateRef.current;
    if (!et.trim() || !eid) return;
    onEditComment(eid, post.id, et.trim());
    setEditingId(null);
  }, [onEditComment, post.id]);

  const cbCancelEdit = useCallback(() => setEditingId(null), []);
  const cbEditTextChange = useCallback((v: string) => setEditText(v), []);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center animate-in fade-in duration-150">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl border border-border flex flex-col max-h-[80vh] animate-in slide-in-from-bottom-4 duration-200">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            Comments
            {isLoading
              ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              : <span className="text-muted-foreground font-normal">· {post.comments.length}</span>}
          </h3>
          <button onClick={onClose} className="h-7 w-7 rounded-full bg-muted flex items-center justify-center hover:bg-secondary transition-colors">
            <X className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>
        {post.images.length > 0 && (
          <div className="px-5 pt-3">
            <img
              src={post.images[0]}
              alt="post"
              className="w-full max-h-40 object-cover rounded-xl cursor-pointer"
              onClick={() => setLightboxSrc(post.images[0])}
            />
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {post.comments.length === 0 && (
            <div className="text-center py-8">
              {isLoading
                ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
                : <p className="text-sm text-muted-foreground">No comments yet. Be the first!</p>}
            </div>
          )}
          {topLevel.map(c => (
            <div key={c.id}>
              <CommentItem
                c={c} isReply={false}
                isEditing={editingId === c.id} editText={editingId === c.id ? editText : ""}
                currentUserId={currentUserId} postUserId={post.user_id} postId={post.id}
                onStartEdit={cbStartEdit} onSubmitEdit={cbSubmitEdit} onCancelEdit={cbCancelEdit} onEditTextChange={cbEditTextChange}
                onDelete={onDeleteComment} onReport={onReportComment} onReply={cbStartReply} onNavigate={navigate}
              />
              {(repliesMap[c.id] || []).map(r => (
                <CommentItem key={r.id}
                  c={r} isReply={true}
                  isEditing={editingId === r.id} editText={editingId === r.id ? editText : ""}
                  currentUserId={currentUserId} postUserId={post.user_id} postId={post.id}
                  onStartEdit={cbStartEdit} onSubmitEdit={cbSubmitEdit} onCancelEdit={cbCancelEdit} onEditTextChange={cbEditTextChange}
                  onDelete={onDeleteComment} onReport={onReportComment} onReply={cbStartReply} onNavigate={navigate}
                />
              ))}
            </div>
          ))}
        </div>
        <div className="px-5 py-4 border-t border-border shrink-0">
          {replyingTo && (
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs text-primary font-medium">Replying to @{replyingTo.username || replyingTo.author}</span>
              <button onClick={() => { setReplyingTo(null); setText(""); }} className="ml-auto text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {mentionSuggestions.length > 0 && (
            <div className="mb-2 bg-card border border-border rounded-lg shadow-lg overflow-hidden">
              {mentionSuggestions.map((m, idx) => (
                <button key={m.id} type="button" onMouseDown={() => selectMention(m)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm transition-colors ${idx === mentionIndex ? "bg-secondary" : "hover:bg-secondary"}`}>
                  <Avatar initials={m.name.slice(0, 2).toUpperCase()} color={m.color} url={m.avatarUrl} size="sm" />
                  <div className="flex flex-col items-start min-w-0">
                    <span className="font-medium text-foreground leading-tight">{m.name}</span>
                    {m.username && <span className="text-xs text-muted-foreground leading-tight">@{m.username}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <Avatar initials={user.avatar} color={user.color} url={user.avatarUrl || undefined} size="sm" />
            <div className="flex-1 flex gap-2">
              <Textarea ref={inputRef} value={text} onChange={handleTextChange}
                placeholder={replyingTo ? `Reply to @${replyingTo.username || replyingTo.author}…` : "Write a comment…"} rows={1}
                className="resize-none text-sm min-h-[38px] max-h-[100px] py-2"
                onKeyDown={(e) => {
                  if (mentionSuggestions.length > 0) {
                    if (e.key === "ArrowDown") { e.preventDefault(); setMentionIndex(i => Math.min(i + 1, mentionSuggestions.length - 1)); return; }
                    if (e.key === "ArrowUp") { e.preventDefault(); setMentionIndex(i => Math.max(i - 1, 0)); return; }
                    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); selectMention(mentionSuggestions[mentionIndex]); return; }
                    if (e.key === "Escape") { setMentionSuggestions([]); setMentionStart(-1); return; }
                  }
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
                }} />
              <button onClick={submit} disabled={!text.trim()}
                className="h-9 w-9 rounded-lg bg-primary text-primary-foreground flex items-center justify-center hover:opacity-90 transition-opacity disabled:opacity-40 shrink-0">
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
      {lightboxSrc && <ImageLightbox images={[lightboxSrc]} onClose={() => setLightboxSrc(null)} />}
    </div>
  );
}

// ── Edit Post Dialog ───────────────────────────────────────────────────────
function EditPostDialog({ post, open, onClose, onSave, userId }: {
  post: Post; open: boolean; onClose: () => void;
  onSave: (id: string, content: string, tag: string, images: string[], video?: string) => void;
  userId: string;
}) {
  const [content, setContent] = useState(post.content);
  const [tag, setTag] = useState(post.tag);
  const [images, setImages] = useState<string[]>(post.images);
  const [video, setVideo] = useState<string|undefined>(post.video);
  const [editUploading, setEditUploading] = useState(false);

  const removeImageAt = async (i: number) => {
    const url = images[i];
    if (url) await deleteFromStorage(url);
    setImages(p => p.filter((_, idx) => idx !== i));
  };
  const removeVideo = async () => { if (video) await deleteFromStorage(video); setVideo(undefined); };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Edit Post</DialogTitle></DialogHeader>
        <div className="space-y-4 py-2">
          <div className="flex flex-wrap gap-2">
            {POST_TAGS.map((t) => <Badge key={t} variant={tag===t?"default":"outline"} className="cursor-pointer" onClick={() => setTag(t)}>{t}</Badge>)}
          </div>
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} />
          {video && (
            <div className="relative rounded-xl overflow-hidden">
              <video src={video} controls disablePictureInPicture
                controlsList="nodownload nopictureinpicture noplaybackrate"
                className="w-full max-h-48 rounded-xl" />
              <button onClick={removeVideo} className="absolute top-2 right-2 h-7 w-7 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70"><X className="h-3.5 w-3.5"/></button>
            </div>
          )}
          {!video && (
            <MediaUploadBar
              images={images}
              onAddImage={url => setImages(p => [...p, url])}
              onRemoveImage={removeImageAt}
              onVideo={setVideo}
              onUploadingChange={setEditUploading}
              hasVideo={!!video}
              userId={userId}
            />
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { onSave(post.id, content, tag, images, video); onClose(); }} disabled={!content.trim() || editUploading} className="gap-1.5">
            <Check className="h-4 w-4"/> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


// ── Post Card ──────────────────────────────────────────────────────────────
// OPT: wrapped in memo with a custom comparator — only re-renders when this
// specific post's like/save status or content actually changes, not when any
// other state in the Feed changes (dialogs opening, search input, etc.)
const PostCard = memo(function PostCard({ post, likedPosts, savedPosts, onLike, onSave, onComment, onDelete, onEdit, onHide, onReport, onShare }: {
  post: Post; likedPosts: Set<string>; savedPosts: Set<string>;
  onLike:(id:string)=>void; onSave:(id:string)=>void; onComment:(p:Post)=>void;
  onDelete:(id:string)=>void; onEdit:(p:Post)=>void; onHide:(id:string)=>void;
  onReport:(id:string)=>void; onShare:(id:string)=>void;
}) {
  const isLiked = likedPosts.has(post.id);
  const isSaved = savedPosts.has(post.id);
  const navigate = useNavigate();
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const POST_PREVIEW_WORDS = 150;
  const postWords = post.content.split(/\s+/);
  const needsReadMore = postWords.length > POST_PREVIEW_WORDS;
  const displayContent = !expanded && needsReadMore
    ? postWords.slice(0, POST_PREVIEW_WORDS).join(" ") + "…"
    : post.content;

  const goToProfile = () => {
    if (post.authorDeleted) return;
    if (post.isOwn) { navigate("/profile"); return; }
    navigate(`/profile/${post.user_id}`);
  };

  return (
    <>
      <div data-post-id={post.id}
        className="rounded-xl border border-border bg-card hover:shadow-sm overflow-hidden">
        <div className="flex items-center gap-3 px-5 pt-5 pb-3">
          <div className={`shrink-0 ${!post.authorDeleted ? "cursor-pointer hover:opacity-80 transition-opacity" : ""}`} onClick={goToProfile}>
            <Avatar initials={post.authorDeleted ? "?" : post.avatar} color={post.authorDeleted ? "bg-muted" : post.avatarColor} url={post.authorDeleted ? undefined : post.avatarUrl}/>
          </div>
          <div className="flex-1 min-w-0">
            <span className={`inline-flex items-center gap-1 font-semibold text-sm text-left ${post.authorDeleted ? "text-muted-foreground italic" : "text-foreground cursor-pointer hover:underline"}`} onClick={goToProfile}>
              {post.author}
              {!post.authorDeleted && post.authorRole === "admin" && (
                <span title="Verified" className="shrink-0 h-4 w-4 rounded-full bg-blue-500 inline-flex items-center justify-center">
                  <Check className="h-2.5 w-2.5 text-white stroke-[3]" />
                </span>
              )}
            </span>
            <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
              {!post.authorDeleted && <><MapPin className="h-3 w-3 shrink-0"/> {post.location} · </>}{post.time}
            </p>
          </div>
          <span className="text-[10px] text-muted-foreground/70 shrink-0 font-normal">{post.tag}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="h-8 w-8 rounded-full flex items-center justify-center text-muted-foreground hover:bg-muted transition-colors ml-1">
                <MoreHorizontal className="h-4 w-4"/>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={()=>onSave(post.id)} className="gap-2">
                {isSaved?<BookmarkCheck className="h-4 w-4 text-primary"/>:<Bookmark className="h-4 w-4"/>}
                {isSaved?"Saved":"Save post"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={()=>onShare(post.id)} className="gap-2"><Share2 className="h-4 w-4"/> Share</DropdownMenuItem>
              {post.isOwn ? (
                <>
                  <DropdownMenuSeparator/>
                  <DropdownMenuItem onClick={()=>onEdit(post)} className="gap-2"><Edit3 className="h-4 w-4"/> Edit post</DropdownMenuItem>
                  <DropdownMenuItem onClick={()=>onDelete(post.id)} className="gap-2 text-destructive focus:text-destructive"><Trash2 className="h-4 w-4"/> Delete post</DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuSeparator/>
                  <DropdownMenuItem onClick={()=>onHide(post.id)} className="gap-2"><EyeOff className="h-4 w-4"/> Not interested</DropdownMenuItem>
                  <DropdownMenuSeparator/>
                  <DropdownMenuItem onClick={()=>onReport(post.id)} className="gap-2 text-destructive focus:text-destructive"><Flag className="h-4 w-4"/> Report post</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="px-5 pb-3">
          <p className="text-sm text-foreground leading-relaxed break-words">{displayContent}</p>
          {needsReadMore && (
            <button onClick={e => { e.stopPropagation(); setExpanded(v => !v); }}
              className="text-xs text-primary font-medium mt-1 hover:opacity-75 transition-opacity">
              {expanded ? "Show less" : "Read more"}
            </button>
          )}
        </div>
        {post.images.length > 0 && (
          <div className="px-5 pb-3">
            <ImageCarousel images={post.images} onClickIndex={i => setLightbox({ images: post.images, index: i })} />
          </div>
        )}
        {post.video && <div className="px-5 pb-3"><SmartVideo src={post.video} /></div>}
        <div className="flex items-center gap-1 border-t border-border px-3 py-2">
          <button onClick={()=>onLike(post.id)} className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-colors ${isLiked?"text-rose-500 bg-rose-50":"text-muted-foreground hover:bg-muted"}`}>
            <Heart className={`h-4 w-4 ${isLiked?"fill-current":""}`}/> {Math.max(0, post.likes)}
          </button>
          <button onClick={()=>onComment(post)} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg text-muted-foreground hover:bg-muted transition-colors">
            <MessageCircle className="h-4 w-4"/> {post.commentCount}
          </button>
          <button onClick={()=>onSave(post.id)} className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-colors ml-auto ${isSaved?"text-primary bg-primary/10":"text-muted-foreground hover:bg-muted"}`}>
            <Bookmark className={`h-4 w-4 ${isSaved?"fill-current":""}`}/><span className="hidden sm:inline">{isSaved?"Saved":"Save"}</span>
          </button>
          <button onClick={()=>onShare(post.id)} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg text-muted-foreground hover:bg-muted transition-colors" title="Share">
            <Share2 className="h-4 w-4"/>
          </button>
        </div>
      </div>
      {lightbox && <ImageLightbox images={lightbox.images} startIndex={lightbox.index} onClose={() => setLightbox(null)} />}
    </>
  );
}, (prev, next) => {
  // OPT: only re-render if this post's data, like, or save status changed
  return (
    prev.post === next.post &&
    prev.likedPosts.has(prev.post.id) === next.likedPosts.has(next.post.id) &&
    prev.savedPosts.has(prev.post.id) === next.savedPosts.has(next.post.id)
  );
});

// ── Send to Connections Dialog ─────────────────────────────────────────────


// ── Feed Skeleton ──────────────────────────────────────────────────────────
function FeedSkeleton() {
  return (
    <div className="space-y-4">
      {[1,2,3].map(i => (
        <div key={i} className="rounded-xl border border-border bg-card p-5 animate-pulse">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-10 w-10 rounded-full bg-muted shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3 bg-muted rounded w-32" />
              <div className="h-2.5 bg-muted rounded w-20" />
            </div>
          </div>
          <div className="space-y-2 mb-4">
            <div className="h-3 bg-muted rounded w-full" />
            <div className="h-3 bg-muted rounded w-4/5" />
            <div className="h-3 bg-muted rounded w-2/3" />
          </div>
          <div className="flex gap-4">
            <div className="h-3 bg-muted rounded w-12" />
            <div className="h-3 bg-muted rounded w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main Feed ──────────────────────────────────────────────────────────────
export default function Feed() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useUser();
  const [loading, setLoading] = useState(true);
  const [postSearch, setPostSearch] = useState("");
  const [activePostTag, setActivePostTag] = useState("All");
  const [feedSort, setFeedSort] = useState<"relevant" | "newest">("relevant");
  const [connectedUserIds, setConnectedUserIds] = useState<Set<string>>(new Set());

  const [posts, setPosts] = useState<Post[]>([]);
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set());
  const [savedPosts, setSavedPosts] = useState<Set<string>>(new Set());
  const [commentingPost, setCommentingPost] = useState<Post|null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [editingPost, setEditingPost] = useState<Post|null>(null);
  const [shareTarget, setShareTarget] = useState<{type:"post";id:string;content?:{text:string;authorName:string;type:"post";postId?:string;imageUrl?:string}}|null>(null);
  const [reportTarget, setReportTarget] = useState<{type:"post"|"comment";id:string}|null>(null);
  const [blockedUserIds, setBlockedUserIds] = useState<Set<string>>(new Set());

  // Pagination
  const [postsHasMore, setPostsHasMore] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const postsCursorRef = useRef<string | null>(null);
  const deepLinkHandledRef = useRef<string | null>(null);
  const feedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Like debounce: tracks the timer per post-id and the "last known server state"
  // so rapid taps collapse into a single API call with the final desired state.
  const likeDebounceRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const likeServerStateRef = useRef<Map<string, boolean>>(new Map()); // true = liked on server
  const likeDesiredRef = useRef<Map<string, boolean>>(new Map());     // true = user wants liked
  const postsEndRef = useRef<HTMLDivElement | null>(null);

  // OPT: grouped compose state — fewer useState hooks, fewer re-renders when
  // one compose field changes (only the compose area re-renders, not the whole feed)
  const [postDialog, setPostDialog] = useState({
    open: false, content: "", tag: "General",
    images: [] as string[],
    imageFiles: [] as File[],
    video: undefined as string|undefined,
    videoFile: undefined as File|undefined,
    uploading: false,
    publishing: false,
  });

  // Open post dialog when triggered from sidebar "New Post" button on any page
  useEffect(() => {
    const handler = () => setPostDialog(d => ({ ...d, open: true }));
    window.addEventListener("prolifier:new-post", handler);
    return () => window.removeEventListener("prolifier:new-post", handler);
  }, []);

  // ── Deep-link: scroll + highlight post when ?post=<id> or ?highlight=<id> is in the URL ──
  // Two-layer guard: ref stores the handled post ID (survives posts state changes)
  // + URL is cleared so remounting Feed finds no param to trigger on
  useEffect(() => {
    const postId = searchParams.get("post") || searchParams.get("highlight");
    if (!postId || posts.length === 0) return;
    if (deepLinkHandledRef.current === postId) return; // already handled this link
    const target = posts.find(p => p.id === postId);
    if (target) {
      deepLinkHandledRef.current = postId;
      navigate("/feed", { replace: true });
      setTimeout(() => {
        const el = document.querySelector(`[data-post-id="${postId}"]`) as HTMLElement | null;
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.style.transition = "box-shadow 0.6s ease-out";
        el.style.boxShadow = "0 0 0 2px hsl(var(--primary))";
        setTimeout(() => { el.style.boxShadow = ""; }, 1000);
      }, 300);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts]);



  // ── Feed stale cache — show last feed instantly on return visits ─────────────
  // WHY: Without this, every page visit shows a blank spinner until the API responds.
  // v2 key busts all pre-algorithm caches written before ranking was added.
  const FEED_CACHE_KEY = `prolifier:feed:v2:${user.id}`;
  const FEED_CACHE_TTL = 5 * 60 * 1000; // 5 minutes — stale ranked order is confusing
  const LIKED_CACHE_KEY = `prolifier:liked:${user.id}`;

  // Persist liked IDs to a lightweight separate cache so they survive page reloads
  // without waiting for the full feed API response.
  const persistLiked = useCallback((liked: Set<string>) => {
    try { localStorage.setItem(LIKED_CACHE_KEY, JSON.stringify([...liked])); } catch {}
  }, [LIKED_CACHE_KEY]);

  // Also patch the feed cache so the isLiked flag is correct on next cold load.
  const patchFeedCacheLike = useCallback((postId: string, isLiked: boolean) => {
    try {
      const raw = localStorage.getItem(FEED_CACHE_KEY);
      if (!raw) return;
      const cached = JSON.parse(raw);
      cached.posts = (cached.posts || []).map((p: any) =>
        p.id === postId ? { ...p, isLiked } : p
      );
      localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(cached));
    } catch {}
  }, [FEED_CACHE_KEY]);


  const applyFeedData = useCallback((rawPosts: any[]) => {
    const mappedPosts: Post[] = (rawPosts || []).map((p: any) => ({
      id: p.id, user_id: p.user_id,
      author: p.profiles?.deleted_at ? "Deleted Account" : (p.profiles?.name || p.author || "Unknown"),
      avatar: p.profiles?.deleted_at ? "?" : (p.profiles?.avatar || p.avatar || "?"),
      avatarUrl: p.profiles?.deleted_at ? undefined : (p.profiles?.avatar_url || p.avatarUrl || undefined),
      avatarColor: p.profiles?.deleted_at ? "bg-muted-foreground" : (p.profiles?.color || p.avatarColor || "bg-primary"),
      location: p.profiles?.deleted_at ? "" : (p.profiles?.location || p.location || ""),
      authorDeleted: !!p.profiles?.deleted_at || !!p.authorDeleted,
      authorRole: p.profiles?.role || p.authorRole || "user",
      tag: p.tag, time: timeAgo(p.created_at), createdAt: p.created_at, content: p.content,
      images: p.image_urls?.length > 0 ? p.image_urls : (p.image_url ? [p.image_url] : (p.images || [])),
      video: p.video_url || p.video || undefined,
      likes: p.likes || 0, commentCount: p.comment_count || p.commentCount || 0,
      isOwn: p.isOwn ?? (p.user_id === user.id),
      comments: [],
    }));
    setPosts(mappedPosts);
    // Merge API liked state with local cache — local cache wins for any post the
    // user has liked/unliked since the last feed write (avoids 1-2s flicker).
    const apiLiked = new Set<string>((rawPosts || []).filter((p: any) => p.isLiked).map((p: any) => p.id));
    try {
      const raw = localStorage.getItem(LIKED_CACHE_KEY);
      if (raw) JSON.parse(raw).forEach((id: string) => apiLiked.add(id));
    } catch {}
    setLikedPosts(apiLiked);
    setSavedPosts(new Set((rawPosts || []).filter((p: any) => p.isSaved).map((p: any) => p.id)));
    setPostsHasMore((rawPosts || []).length >= 15);
    if ((rawPosts || []).length > 0) postsCursorRef.current = rawPosts[rawPosts.length - 1].created_at;
  }, [user.id]);

  const fetchFeed = useCallback(async (isRetry = false) => {
    if (!user.id) return;

    // Show cached data if fresh enough — skip stale cache so ranked order isn't masked.
    try {
      const raw = localStorage.getItem(FEED_CACHE_KEY);
      if (raw) {
        const { ts, posts: cp } = JSON.parse(raw);
        if (cp && cp.length > 0 && Date.now() - (ts ?? 0) < FEED_CACHE_TTL) {
          applyFeedData(cp);
          setLoading(false);
        } else {
          localStorage.removeItem(FEED_CACHE_KEY);
        }
      }
    } catch {}

    logger.info("feed.load.start", { userId: user.id });
    try {
      const { posts: rawPosts, nextCursor } = await getFeed();

      if (!isRetry && (!rawPosts || rawPosts.length === 0)) {
        if (feedRetryTimerRef.current) clearTimeout(feedRetryTimerRef.current);
        feedRetryTimerRef.current = setTimeout(() => fetchFeed(true), 2000);
        return;
      }

      applyFeedData(rawPosts ?? []);

      if (rawPosts && rawPosts.length > 0) {
        postsCursorRef.current = nextCursor ?? rawPosts[rawPosts.length - 1].created_at;
        recordImpressions(rawPosts.map((p: any) => p.id));
        try {
          localStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ ts: Date.now(), posts: rawPosts }));
        } catch {}
      } else {
        // API returned 0 posts — clear stale cache so deleted content doesn't persist
        try { localStorage.removeItem(FEED_CACHE_KEY); } catch {}
      }

      setLoading(false);
      logger.info("feed.load.done", { userId: user.id, postCount: rawPosts?.length ?? 0 });
    } catch (err: any) {
      if (isAbortError(err)) {
        if (!isRetry) {
          if (feedRetryTimerRef.current) clearTimeout(feedRetryTimerRef.current);
          feedRetryTimerRef.current = setTimeout(() => fetchFeed(true), 2000);
        } else {
          setLoading(false);
        }
        return;
      }
      logger.error("feed.load.error", { error: err.message });
      if (!isRetry) {
        if (feedRetryTimerRef.current) clearTimeout(feedRetryTimerRef.current);
        feedRetryTimerRef.current = setTimeout(() => fetchFeed(true), 2000);
      } else {
        toast({ title: "Failed to load feed", description: err.message, variant: "destructive" });
        setLoading(false);
      }
    }
  }, [user.id]);

  // Load liked IDs from cache instantly on mount — shows hearts before API responds
  useEffect(() => {
    if (!user.id) return;
    try {
      const raw = localStorage.getItem(LIKED_CACHE_KEY);
      if (raw) setLikedPosts(new Set(JSON.parse(raw)));
    } catch {}
  }, [user.id]);

  useEffect(() => {
    fetchFeed();
    return () => {
      if (feedRetryTimerRef.current) clearTimeout(feedRetryTimerRef.current);
    };
  }, [fetchFeed]);

  // Fetch connected user IDs for relevance sorting
  useEffect(() => {
    if (!user.id) return;
    apiGet<any[]>("/api/connections")
      .then(data => setConnectedUserIds(new Set((data || []).map((c: any) =>
        c.requester_id === user.id ? c.receiver_id : c.requester_id
      ))))
      .catch(() => {});
  }, [user.id]);

  // Re-fetch when user returns to the tab — catches posts missed while away
  useEffect(() => {
    let lastFetch = Date.now();
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastFetch > 90_000) {
        lastFetch = Date.now();
        fetchFeed();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [fetchFeed]);

  const fetchMorePosts = useCallback(async () => {
    if (!postsCursorRef.current || loadingMorePosts) return;
    setLoadingMorePosts(true);
    try {
      const { posts: rawPosts, nextCursor } = await getFeed(postsCursorRef.current);
      const more: Post[] = (rawPosts || []).map((p: any) => ({
        id: p.id, user_id: p.user_id,
        author: p.profiles?.deleted_at ? "Deleted Account" : (p.profiles?.name || p.author || "Unknown"),
        avatar: p.profiles?.deleted_at ? "?" : (p.profiles?.avatar || p.avatar || "?"),
        avatarUrl: p.profiles?.deleted_at ? undefined : (p.profiles?.avatar_url || p.avatarUrl || undefined),
        avatarColor: p.profiles?.deleted_at ? "bg-muted-foreground" : (p.profiles?.color || p.avatarColor || "bg-primary"),
        location: p.profiles?.deleted_at ? "" : (p.profiles?.location || p.location || ""),
        authorDeleted: !!p.profiles?.deleted_at || !!p.authorDeleted,
        authorRole: p.profiles?.role || p.authorRole || "user",
        tag: p.tag, time: timeAgo(p.created_at), createdAt: p.created_at, content: p.content,
        images: p.image_urls?.length > 0 ? p.image_urls : (p.image_url ? [p.image_url] : (p.images || [])),
        video: p.video_url || p.video || undefined,
        likes: p.likes || 0, commentCount: p.comment_count || p.commentCount || 0,
        isOwn: p.isOwn ?? (p.user_id === user.id), comments: [],
      }));
      setLikedPosts(prev => {
        const n = new Set(prev);
        (rawPosts || []).filter((p: any) => p.isLiked).forEach((p: any) => n.add(p.id));
        return n;
      });
      setSavedPosts(prev => {
        const n = new Set(prev);
        (rawPosts || []).filter((p: any) => p.isSaved).forEach((p: any) => n.add(p.id));
        return n;
      });
      setPosts(prev => [...prev, ...more.filter(p => !blockedUserIds.has(p.user_id))]);
      setPostsHasMore((rawPosts || []).length >= 15);
      if ((rawPosts || []).length > 0) postsCursorRef.current = nextCursor ?? rawPosts[rawPosts.length - 1].created_at;
    } catch (e) { console.error("[fetchMorePosts]", e); }
    setLoadingMorePosts(false);
  }, [loadingMorePosts, user.id]);

  // ── Infinite scroll — auto-load more when sentinel div enters viewport ───────
  const postsHasMoreRef = useRef(postsHasMore);
  const loadingMorePostsRef = useRef(loadingMorePosts);
  useEffect(() => { postsHasMoreRef.current = postsHasMore; }, [postsHasMore]);
  useEffect(() => { loadingMorePostsRef.current = loadingMorePosts; }, [loadingMorePosts]);

  useEffect(() => {
    const el = postsEndRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting && postsHasMoreRef.current && !loadingMorePostsRef.current) fetchMorePosts(); },
      { rootMargin: "600px", threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [fetchMorePosts]);

  // Real-time removed to reduce Supabase Disk IO.
  // Feed refreshes on tab focus (90s throttle) and after own post/collab actions.

  // ── Post Actions ──────────────────────────────────────────────────────
  // OPT: optimistic UI — state updates instantly, DB write happens in background
  const handleLike = useCallback((id: string) => {
    const post = posts.find(p => p.id === id);
    if (post && blockedUserIds.has(post.user_id)) return;

    const was = likedPosts.has(id);
    const desired = !was;

    // If no server state recorded yet, record the pre-tap server state
    if (!likeServerStateRef.current.has(id)) {
      likeServerStateRef.current.set(id, was);
    }
    likeDesiredRef.current.set(id, desired);

    // Optimistic update — instant feedback on every tap
    setLikedPosts(p => { const n = new Set(p); desired ? n.add(id) : n.delete(id); persistLiked(n); return n; });
    setPosts(p => p.map(x => x.id === id ? { ...x, likes: Math.max(0, was ? x.likes - 1 : x.likes + 1) } : x));
    patchFeedCacheLike(id, desired);

    // Cancel any previous pending API call for this post, schedule new one
    const existing = likeDebounceRef.current.get(id);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(async () => {
      likeDebounceRef.current.delete(id);
      const serverState = likeServerStateRef.current.get(id) ?? false;
      const finalDesired = likeDesiredRef.current.get(id) ?? desired;
      likeServerStateRef.current.delete(id);
      likeDesiredRef.current.delete(id);

      // Skip if final state matches server — e.g. like then unlike = no-op
      if (finalDesired === serverState) return;

      try {
        const result = finalDesired ? await likePost(id) : await unlikePost(id);
        // Sync the authoritative count from the server
        if (result?.likes != null) {
          setPosts(p => p.map(x => x.id === id ? { ...x, likes: result.likes! } : x));
        }
      } catch (err: any) {
        if (err?.message === "Already liked") {
          // 409: we thought it wasn't liked but it was — keep optimistic state, sync count if available
          setLikedPosts(p => { const n = new Set(p); n.add(id); persistLiked(n); return n; });
          if (err?.likes != null) {
            setPosts(p => p.map(x => x.id === id ? { ...x, likes: err.likes } : x));
          }
          return;
        }
        // Genuine error — revert to server state
        setLikedPosts(p => { const n = new Set(p); serverState ? n.add(id) : n.delete(id); persistLiked(n); return n; });
        setPosts(p => p.map(x => x.id === id ? { ...x, likes: Math.max(0, finalDesired ? x.likes - 1 : x.likes + 1) } : x));
        patchFeedCacheLike(id, serverState);
      }
    }, 300);

    likeDebounceRef.current.set(id, timer);
  }, [likedPosts, posts, user.id, user.name]);

  const handleSavePost = useCallback(async (id: string) => {
    const was = savedPosts.has(id);
    setSavedPosts(p => { const n = new Set(p); was ? n.delete(id) : n.add(id); return n; });
    if (was) {
      await unsavePost(id).catch(() => {});
      toast({ title: "Post unsaved" });
    } else {
      await savePost(id).catch(() => {});
      toast({ title: "Post saved! 🔖" });
    }
  }, [savedPosts, user.id]);

  // OPT: lazy comment loading — open sheet immediately, fetch comments in background
  const handleOpenComments = useCallback(async (post: Post) => {
    // Block check — don't allow commenting on posts from blocked/blocking users
    if (blockedUserIds.has(post.user_id)) return;
    // Open sheet instantly so user sees it right away
    setCommentingPost(post);
    // If comments already loaded, nothing more to do
    if (post.comments.length > 0) return;
    setCommentsLoading(true);
    try {
      // Two parallel queries: comments + profiles — faster than a joined select
      const { data: commentsData, error: commentsError } = await (supabase as any)
        .from("comments")
        .select("id, user_id, parent_id, text, created_at")
        .eq("post_id", post.id)
        .order("created_at", { ascending: true });
      if (commentsError) throw new Error(commentsError.message);
      const rows = commentsData || [];
      const userIds = [...new Set(rows.map((c: any) => c.user_id))] as string[];
      const { data: profilesData } = userIds.length > 0
        ? await (supabase as any).from("profiles").select("id, name, username, avatar, color, avatar_url, role").in("id", userIds)
        : { data: [] };
      const profileMap: Record<string, any> = {};
      (profilesData || []).forEach((p: any) => { profileMap[p.id] = p; });
      const loadedComments: Comment[] = rows.map((c: any) => {
        const p = profileMap[c.user_id] || {};
        return {
          id: c.id,
          user_id: c.user_id,
          author: p.name || "Unknown",
          username: p.username || undefined,
          avatar: p.avatar || "?",
          avatarUrl: p.avatar_url || undefined,
          color: p.color || "bg-primary",
          text: c.text,
          time: timeAgo(c.created_at),
          parentId: c.parent_id || null,
          role: p.role || "user",
        };
      });
      // Filter out comments from blocked users (both directions)
      const visibleComments = loadedComments.filter(c => !blockedUserIds.has(c.user_id));
      // Use real fetched count — comment_count column is often stale/wrong
      const updatedPost = { ...post, comments: visibleComments, commentCount: visibleComments.length };
      setPosts(p => p.map(x => x.id === post.id ? updatedPost : x));
      setCommentingPost(prev => prev?.id === post.id ? updatedPost : prev);
    } catch {
      toast({ title: "Couldn't load comments. Tap to retry.", variant: "destructive" });
      setCommentingPost(null);
    } finally {
      setCommentsLoading(false);
    }
  }, [blockedUserIds]);

  const handleAddComment = useCallback(async (postId: string, text: string, parentId?: string | null) => {
    const pre = checkContent(text);
    if (!pre.allowed) { toast({ title: pre.message!, variant: "destructive" }); return; }
    let data: any;
    try {
      data = await addComment(postId, { text, parentId: parentId ?? null });
    } catch (err: any) {
      const modMsg = parseModerationError(err);
      toast({ title: modMsg ?? "Failed to post comment", variant: "destructive" });
      return;
    }
    const newComment: Comment = {
      id: data.id, user_id: data.user_id || user.id,
      author: data.profiles?.name || data.author || user.name,
      username: data.profiles?.username || data.username || user.username || undefined,
      avatar: data.profiles?.avatar || data.avatar || user.avatar,
      avatarUrl: data.profiles?.avatar_url || data.avatarUrl || user.avatarUrl || undefined,
      color: data.profiles?.color || data.color || user.color,
      text: data.text || text, time: "Just now",
      parentId: parentId ?? null,
      role: data.profiles?.role || data.role || user.role,
    };
    setPosts(p => p.map(x => x.id === postId ? { ...x, comments: [...x.comments, newComment], commentCount: x.commentCount + 1 } : x));
    setCommentingPost(prev => prev ? { ...prev, comments: [...prev.comments, newComment], commentCount: prev.commentCount + 1 } : null);
    const post = posts.find(p => p.id === postId);
    // When this is a reply, notify the parent comment's author
    if (parentId) {
      const allComments = commentingPost?.comments ?? post?.comments ?? [];
      const parentComment = allComments.find(c => c.id === parentId);
      if (parentComment && parentComment.user_id !== user.id && parentComment.user_id !== post?.user_id) {
        createNotification({
          userId: parentComment.user_id,
          type: "comment",
          text: `${user.name} replied to your comment`,
          subtext: text.slice(0, 60),
          action: `post:${postId}`,
          actorId: user.id,
        });
      }
    }
    // Notify @mentioned users — match by username or name
    const mentionMatches = [...new Set((text.match(/@([\w\u00A0][\w\u00A0]*)/g) || []).map(m => m.slice(1).replace(/\u00A0/g, " ").trim()))];
    if (mentionMatches.length > 0) {
      const mentioned = await Promise.all(
        mentionMatches.map(handle => searchUsers(handle).catch(() => [] as any[]))
      ).then(results => results.flat());
      (mentioned || []).forEach((p: any) => {
        if (p.id !== user.id) {
          createNotification({ userId: p.id, type: "comment", text: `${user.name} mentioned you in a comment`, subtext: text.slice(0, 60), action: "feed", actorId: user.id });
        }
      });
    }
  }, [posts, commentingPost, user.id, user.name, user.avatar, user.color, user.avatarUrl]);

  const handleDeleteComment = useCallback(async (commentId: string, postId: string) => {
    await deleteComment(postId, commentId).catch(() => {});
    // Remove the comment and any replies to it (cascaded in DB)
    const prune = (comments: Comment[]) => comments.filter(c => c.id !== commentId && c.parentId !== commentId);
    setPosts(p => p.map(x => {
      if (x.id !== postId) return x;
      const kept = prune(x.comments);
      // Decrement by the number of removed entries (comment + its replies)
      const removed = x.comments.length - kept.length;
      return { ...x, comments: kept, commentCount: Math.max(0, x.commentCount - removed) };
    }));
    setCommentingPost(prev => {
      if (!prev || prev.id !== postId) return prev;
      const kept = prune(prev.comments);
      const removed = prev.comments.length - kept.length;
      return { ...prev, comments: kept, commentCount: Math.max(0, prev.commentCount - removed) };
    });
  }, []);

  const handleReportComment = useCallback((commentId: string) => {
    const c = commentingPost?.comments.find(x => x.id === commentId);
    setReportTarget({ type: "comment", id: commentId });
  }, []);

  const handleEditComment = useCallback(async (commentId: string, postId: string, newText: string) => {
    const pre = checkContent(newText);
    if (!pre.allowed) { toast({ title: pre.message!, variant: "destructive" }); return; }
    try {
      await (supabase as any).from("comments")
        .update({ text: newText }).eq("id", commentId).eq("user_id", user.id);
    } catch {
      toast({ title: "Failed to edit comment", variant: "destructive" }); return;
    }
    const patch = (c: Comment) => c.id === commentId ? { ...c, text: newText } : c;
    setPosts(p => p.map(x => x.id === postId ? { ...x, comments: x.comments.map(patch) } : x));
    setCommentingPost(prev => prev && prev.id === postId
      ? { ...prev, comments: prev.comments.map(patch) } : prev);
  }, [user.id]);

  const handleDeletePost = useCallback(async (id: string) => {
    setPosts(p => p.filter(x => x.id !== id));
    toast({ title: "Post deleted" });
    deletePost(id).catch(() => {
      toast({ title: "Delete failed — refreshing feed", variant: "destructive" });
      fetchFeed();
    });
  }, [fetchFeed]);

  const handleEditPost = useCallback(async (id: string, content: string, tag: string, images: string[], video?: string) => {
    const pre = checkContent(content);
    if (!pre.allowed) { toast({ title: pre.message!, variant: "destructive" }); return; }
    try {
      await updatePost(id, { content, tag, image_urls: images });
    } catch (err: any) {
      const modMsg = parseModerationError(err);
      toast({ title: modMsg ?? "Failed to update post", variant: "destructive" });
      return;
    }
    setPosts(p => p.map(x => x.id === id ? { ...x, content, tag, images, video: video || undefined } : x));
    toast({ title: "Post updated ✓" });
  }, []); // functional updater — no need for `posts` in deps

  const handleHidePost = useCallback((id: string) => {
    setPosts(p => p.filter(x => x.id !== id));
    toast({ title: "Post hidden", description: "You won't see posts like this." });
  }, []);

  const uploadQueue = useUploadQueue();

  const handleCreatePost = useCallback(() => {
    if (!postDialog.content.trim() || postDialog.publishing) return;
    const pre = checkContent(postDialog.content);
    if (!pre.allowed) { toast({ title: pre.message!, variant: "destructive" }); return; }

    // Capture everything before closing
    const { content, tag, images, imageFiles, video, videoFile } = postDialog;
    const tempId = `tmp-${Date.now()}`;
    const optimisticPost: Post = {
      id: tempId, user_id: user.id, author: user.name, avatar: user.avatar,
      avatarUrl: user.avatarUrl || undefined, avatarColor: user.color,
      location: user.location,
      authorDeleted: false, authorRole: user.role,
      tag, time: "Just now", createdAt: new Date().toISOString(), content, images, video,
      likes: 0, commentCount: 0, isOwn: true, comments: [],
    };

    // Show post immediately — user can navigate away freely
    setPosts(p => [optimisticPost, ...p]);
    setPostDialog({ open: false, content: "", tag: "General", images: [], imageFiles: [], video: undefined, videoFile: undefined, uploading: false, publishing: false });

    const jobId = uploadQueue.addJob("Post");

    // Background upload + create — no await, survives navigation
    (async () => {
      try {
        // Upload any images that are still blob URLs
        const finalImages: string[] = [];
        for (let i = 0; i < images.length; i++) {
          if (images[i].startsWith("blob:") && imageFiles[i]) {
            const { url } = await uploadPostImage(imageFiles[i], "feed", pct => {
              uploadQueue.updateJob(jobId, { progress: Math.round((i / Math.max(images.length, 1)) * 70 + pct * 0.7 / Math.max(images.length, 1)) });
            });
            URL.revokeObjectURL(images[i]);
            finalImages.push(url);
          } else {
            finalImages.push(images[i]);
          }
        }

        // Upload video if it's still a blob URL
        let finalVideo = video;
        if (video?.startsWith("blob:") && videoFile) {
          uploadQueue.updateJob(jobId, { status: "uploading", progress: 10 });
          const result = await uploadVideo(videoFile, "feed", pct => {
            uploadQueue.updateJob(jobId, { progress: Math.round(pct * 0.85) });
          });
          URL.revokeObjectURL(video);
          finalVideo = result.fallbackUrl;
        }

        uploadQueue.updateJob(jobId, { progress: 90 });

        const data = await createPost({
          content, tag,
          image_urls: finalImages.length > 0 ? finalImages : undefined,
          video_url: finalVideo || undefined,
        });

        const realPost: Post = {
          id: data.id, user_id: user.id, author: user.name, avatar: user.avatar,
          avatarUrl: user.avatarUrl || undefined, avatarColor: user.color,
          location: user.location,
          authorDeleted: false, authorRole: user.role,
          tag, time: "Just now", createdAt: data.created_at || new Date().toISOString(),
          content, images: finalImages, video: finalVideo,
          likes: 0, commentCount: 0, isOwn: true, comments: [],
        };

        setPosts(p => {
          const updated = p.map(x => x.id === tempId ? realPost : x);
          try {
            const cached = localStorage.getItem(FEED_CACHE_KEY);
            const existing = cached ? JSON.parse(cached) : { ts: Date.now(), posts: [] };
            const rawEntry = { id: realPost.id, user_id: user.id, created_at: realPost.createdAt, content, tag, image_urls: finalImages, video_url: finalVideo, likes: 0, comment_count: 0, isOwn: true, isSaved: false, isLiked: false, profiles: { name: user.name, avatar: user.avatar, avatar_url: user.avatarUrl, color: user.color, location: user.location, skills: user.skills, role: user.role } };
            existing.posts = [rawEntry, ...(existing.posts || []).filter((r: any) => r.id !== realPost.id)];
            existing.ts = Date.now();
            localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(existing));
          } catch { /* ignore */ }
          return updated;
        });

        uploadQueue.updateJob(jobId, { status: "done", progress: 100 });
      } catch (err: any) {
        setPosts(p => p.filter(x => x.id !== tempId));
        const modMsg = parseModerationError(err);
        uploadQueue.updateJob(jobId, {
          status: "failed",
          retryFn: () => {
            // Reconstruct post data for retry
            const retryPost: Post = { ...optimisticPost };
            setPosts(p => [retryPost, ...p.filter(x => x.id !== tempId)]);
            uploadQueue.updateJob(jobId, { status: "uploading", progress: 0 });
            handleCreatePost();
          },
        });
        toast({ title: modMsg ?? "Failed to create post", variant: "destructive" });
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postDialog, user]);

  const handleRemovePostImageAt = (i: number) => {
    const url = postDialog.images[i];
    if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    setPostDialog(d => ({ ...d, images: d.images.filter((_, idx) => idx !== i), imageFiles: d.imageFiles.filter((_, idx) => idx !== i) }));
  };
  const handleRemovePostVideo = () => {
    if (postDialog.video?.startsWith("blob:")) URL.revokeObjectURL(postDialog.video);
    setPostDialog(d => ({ ...d, video: undefined, videoFile: undefined }));
  };

  const openShareWithContent = (id: string) => {
    const p = posts.find(x => x.id === id);
    if (!p) return;
    setShareTarget({
      type: "post",
      id: p.id,
      content: {
        type: "post",
        postId: p.id,
        authorName: p.author,
        text: p.content.slice(0, 300) + (p.content.length > 300 ? "…" : ""),
        imageUrl: p.images?.[0] || undefined,
      },
    });
  };

  const shareLink = shareTarget
    ? `${window.location.origin}/post/${shareTarget.id}`
    : "";
  const filteredPosts = useMemo(() => {
    const base = posts.filter(p => {
      if (blockedUserIds.has(p.user_id)) return false;
      const matchTag = activePostTag === "All" || p.tag === activePostTag;
      const q = postSearch.toLowerCase().trim();
      const matchSearch = !q || p.author.toLowerCase().includes(q) || p.content.toLowerCase().includes(q) || p.tag.toLowerCase().includes(q);
      return matchTag && matchSearch;
    });
    if (feedSort === "newest") return [...base].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return base; // "relevant" — preserve backend-ranked order
  }, [posts, activePostTag, postSearch, blockedUserIds, feedSort]);


  // 🪳 PRANK — revert commit "prank: cockroaches on feed" to remove
  const cockroaches = Array.from({ length: 18 }, (_, i) => {
    const size = 80 + Math.random() * 60;
    const startX = Math.random() * 85;
    const startY = Math.random() * 85;
    const duration = 3 + Math.random() * 4;
    const delay = Math.random() * 4;
    const angle = Math.random() * 360;
    return (
      <img
        key={i}
        src="/cockroach.png"
        style={{
          position: "fixed",
          left: `${startX}vw`,
          top: `${startY}vh`,
          width: size,
          height: size,
          zIndex: 99999,
          pointerEvents: "none",
          transformOrigin: "center center",
          animation: `roach-move-${i % 6} ${duration}s ${delay}s infinite linear`,
          opacity: 0.95,
        }}
      />
    );
  });

  return (
    <Layout>
      <style>{`
        @keyframes roach-move-0 { 0%{transform:rotate(0deg) translate(0,0)} 10%{transform:rotate(0deg) translate(60px,0)} 15%{transform:rotate(90deg) translate(60px,0)} 30%{transform:rotate(90deg) translate(60px,80px)} 35%{transform:rotate(180deg) translate(60px,80px)} 50%{transform:rotate(180deg) translate(-40px,80px)} 55%{transform:rotate(270deg) translate(-40px,80px)} 70%{transform:rotate(270deg) translate(-40px,-40px)} 75%{transform:rotate(360deg) translate(-40px,-40px)} 100%{transform:rotate(360deg) translate(0,0)} }
        @keyframes roach-move-1 { 0%{transform:rotate(45deg) translate(0,0)} 12%{transform:rotate(45deg) translate(80px,80px)} 18%{transform:rotate(135deg) translate(80px,80px)} 35%{transform:rotate(135deg) translate(-60px,140px)} 40%{transform:rotate(225deg) translate(-60px,140px)} 55%{transform:rotate(225deg) translate(-120px,0px)} 60%{transform:rotate(315deg) translate(-120px,0px)} 80%{transform:rotate(315deg) translate(0,-60px)} 85%{transform:rotate(45deg) translate(0,-60px)} 100%{transform:rotate(45deg) translate(0,0)} }
        @keyframes roach-move-2 { 0%{transform:rotate(180deg) translate(0,0)} 8%{transform:rotate(180deg) translate(-100px,0)} 14%{transform:rotate(270deg) translate(-100px,0)} 28%{transform:rotate(270deg) translate(-100px,100px)} 34%{transform:rotate(0deg) translate(-100px,100px)} 50%{transform:rotate(0deg) translate(80px,100px)} 56%{transform:rotate(90deg) translate(80px,100px)} 72%{transform:rotate(90deg) translate(80px,-60px)} 78%{transform:rotate(180deg) translate(80px,-60px)} 100%{transform:rotate(180deg) translate(0,0)} }
        @keyframes roach-move-3 { 0%{transform:rotate(270deg) translate(0,0)} 15%{transform:rotate(270deg) translate(0,-90px)} 20%{transform:rotate(0deg) translate(0,-90px)} 38%{transform:rotate(0deg) translate(110px,-90px)} 43%{transform:rotate(90deg) translate(110px,-90px)} 60%{transform:rotate(90deg) translate(110px,70px)} 65%{transform:rotate(180deg) translate(110px,70px)} 82%{transform:rotate(180deg) translate(-50px,70px)} 87%{transform:rotate(270deg) translate(-50px,70px)} 100%{transform:rotate(270deg) translate(0,0)} }
        @keyframes roach-move-4 { 0%{transform:rotate(30deg) translate(0,0)} 10%{transform:rotate(30deg) translate(70px,40px)} 16%{transform:rotate(120deg) translate(70px,40px)} 30%{transform:rotate(120deg) translate(-30px,130px)} 36%{transform:rotate(210deg) translate(-30px,130px)} 52%{transform:rotate(210deg) translate(-110px,30px)} 58%{transform:rotate(300deg) translate(-110px,30px)} 74%{transform:rotate(300deg) translate(-40px,-60px)} 80%{transform:rotate(30deg) translate(-40px,-60px)} 100%{transform:rotate(30deg) translate(0,0)} }
        @keyframes roach-move-5 { 0%{transform:rotate(220deg) translate(0,0)} 12%{transform:rotate(220deg) translate(-80px,60px)} 18%{transform:rotate(310deg) translate(-80px,60px)} 34%{transform:rotate(310deg) translate(-80px,-70px)} 40%{transform:rotate(40deg) translate(-80px,-70px)} 56%{transform:rotate(40deg) translate(90px,-20px)} 62%{transform:rotate(130deg) translate(90px,-20px)} 78%{transform:rotate(130deg) translate(20px,80px)} 84%{transform:rotate(220deg) translate(20px,80px)} 100%{transform:rotate(220deg) translate(0,0)} }
      `}</style>
      {createPortal(cockroaches, document.body)}
      <div className="max-w-2xl mx-auto px-4 py-6">
        <h1 className="text-2xl font-bold mb-6 text-foreground">Prolifier Feed</h1>
        <div className="space-y-4">
          {/* Post search + filter */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground"/>
              <Input placeholder="Search posts…" value={postSearch} onChange={e => setPostSearch(e.target.value)} className="pl-10 h-10"/>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant={activePostTag !== "All" || feedSort !== "relevant" ? "default" : "outline"}
                  size="icon"
                  className="h-10 w-10 shrink-0"
                >
                  <SlidersHorizontal className="h-4 w-4"/>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuLabel className="text-xs font-semibold text-muted-foreground uppercase tracking-wide px-2 py-1.5">
                  Sort by
                </DropdownMenuLabel>
                {(["relevant", "newest"] as const).map(s => (
                  <DropdownMenuItem key={s} onClick={() => setFeedSort(s)} className="flex items-center gap-2">
                    {feedSort === s ? <Check className="h-3.5 w-3.5 shrink-0"/> : <span className="h-3.5 w-3.5 shrink-0"/>}
                    {s === "relevant" ? "Relevant" : "Newest"}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-semibold text-muted-foreground uppercase tracking-wide px-2 py-1.5">
                  Category
                </DropdownMenuLabel>
                {["All", ...POST_TAGS].map(t => (
                  <DropdownMenuItem key={t} onClick={() => setActivePostTag(t)} className="flex items-center gap-2">
                    {activePostTag === t ? <Check className="h-3.5 w-3.5 shrink-0"/> : <span className="h-3.5 w-3.5 shrink-0"/>}
                    {t}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {loading ? <FeedSkeleton /> : filteredPosts.length === 0 ? (
              <div className="text-center py-14 text-muted-foreground">
                <p className="text-sm font-medium mb-1">
                  {postSearch ? `No results for "${postSearch}"` : activePostTag !== "All" ? `No "${activePostTag}" posts yet` : "No posts yet"}
                </p>
                <p className="text-xs">
                  {postSearch || activePostTag !== "All" ? "Try a different search or filter." : "Be the first to share something with the community!"}
                </p>
                {(postSearch || activePostTag !== "All") && (
                  <button className="text-xs text-primary hover:underline mt-1" onClick={() => { setPostSearch(""); setActivePostTag("All"); }}>Clear</button>
                )}
              </div>
            ) : filteredPosts.map(post => (
              <PostCard key={post.id} post={post} likedPosts={likedPosts} savedPosts={savedPosts}
                onLike={handleLike} onSave={handleSavePost} onComment={handleOpenComments}
                onDelete={handleDeletePost} onEdit={setEditingPost} onHide={handleHidePost}
                onReport={id => setReportTarget({type:"post",id})}
                onShare={id => openShareWithContent(id)}
              />
            ))}
          <div ref={postsEndRef} className="h-4" />
          {loadingMorePosts && (
            <div className="flex justify-center pb-4">
              <div className="h-5 w-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            </div>
          )}
        </div>
      </div>

      {/* ── New Post dialog ── */}
      <Dialog open={postDialog.open} onOpenChange={async (v) => {
        if (!v) {
          for (const url of postDialog.images) await deleteFromStorage(url);
          await handleRemovePostVideo();
          setPostDialog(d => ({ ...d, images: [] }));
        }
        setPostDialog(d => ({ ...d, open: v }));
      }}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Post</DialogTitle>
            <DialogDescription>Share your journey, ask a question, or celebrate a milestone.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <label className="text-sm font-medium mb-1.5 block">What's on your mind?</label>
              <Textarea
                value={postDialog.content}
                onChange={e => setPostDialog(d => ({ ...d, content: e.target.value }))}
                maxLength={1000}
                placeholder="Share what you're working on, ask for advice, or celebrate a win..." rows={4}/>
              <p className="text-xs text-muted-foreground text-right mt-1">
                {postDialog.content.length}/1000
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">Category</label>
              <div className="flex flex-wrap gap-2">
                {POST_TAGS.map(t => <Badge key={t} variant={postDialog.tag===t?"default":"outline"} className="cursor-pointer" onClick={() => setPostDialog(d => ({ ...d, tag: t }))}>{t}</Badge>)}
              </div>
            </div>
            {postDialog.video && (
              <div className="relative rounded-xl overflow-hidden">
                <video src={postDialog.video} controls disablePictureInPicture
                  controlsList="nodownload nopictureinpicture noplaybackrate"
                  className="w-full max-h-48 rounded-xl" style={{backgroundColor:"#000"}}/>
                <button onClick={handleRemovePostVideo} className="absolute top-2 right-2 h-7 w-7 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70"><X className="h-3.5 w-3.5"/></button>
              </div>
            )}
            {!postDialog.video && (
              <MediaUploadBar
                images={postDialog.images}
                onAddImage={url => setPostDialog(d => ({ ...d, images: [...d.images, url] }))}
                onRemoveImage={handleRemovePostImageAt}
                onVideo={url => setPostDialog(d => ({ ...d, video: url }))}
                onUploadingChange={v => setPostDialog(d => ({ ...d, uploading: v }))}
                hasVideo={!!postDialog.video}
                userId={user.id}
                deferred
                onImageFile={f => setPostDialog(d => ({ ...d, imageFiles: [...d.imageFiles, f] }))}
                onVideoFile={f => setPostDialog(d => ({ ...d, videoFile: f }))}
              />
            )}
          </div>
          <DialogFooter>
            <Button onClick={handleCreatePost} disabled={!postDialog.content.trim()} className="gap-2">
              <Send className="h-4 w-4"/> Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {commentingPost && <CommentSheet post={commentingPost} currentUserId={user.id} isLoading={commentsLoading} connectedUserIds={connectedUserIds} onClose={() => setCommentingPost(null)} onAddComment={handleAddComment} onDeleteComment={handleDeleteComment} onEditComment={handleEditComment} onReportComment={handleReportComment}/>}
      {editingPost && <EditPostDialog post={editingPost} open={!!editingPost} onClose={() => setEditingPost(null)} onSave={handleEditPost} userId={user.id}/>}
      {shareTarget && <ShareDialog onClose={() => setShareTarget(null)} link={shareLink} content={shareTarget.content}/>}
      {reportTarget && <ReportDialog open={!!reportTarget} onClose={() => setReportTarget(null)} target={reportTarget.type==="post"?"this post":"this comment"} targetType={reportTarget.type} targetId={reportTarget.id}/>}

    </Layout>
  );
}
