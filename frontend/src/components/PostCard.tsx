/**
 * Shared PostCard component — used by Feed, Profile (Posts), and Profile (Saved).
 * Contains SmartVideo, ImageCarousel, ImageLightbox, Avatar, timeAgo, TAG_COLORS.
 */
import { useState, useEffect, useRef, memo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Heart, MessageCircle, MapPin, Bookmark, BookmarkCheck, Share2,
  MoreHorizontal, Edit3, Trash2, Flag, EyeOff, X, Check, ZoomIn,
  Maximize2, ChevronLeft, ChevronRight,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import VideoPlayer from "@/components/VideoPlayer";
import { apiGet } from "@/api/client";

// ── Types ──────────────────────────────────────────────────────────────────────

export type PostComment = {
  id: string; user_id: string; author: string; username?: string;
  avatar: string; avatarUrl?: string; color: string; text: string;
  time: string; parentId?: string | null; role?: string;
};

export type Post = {
  id: string; user_id: string; author: string; avatar: string;
  avatarUrl?: string; avatarColor: string; location: string;
  authorDeleted?: boolean; authorRole?: string;
  tag: string; time: string; createdAt: string; content: string;
  images: string[]; video?: string; likes: number; commentCount: number;
  isOwn: boolean; comments: PostComment[];
};

// ── Constants ─────────────────────────────────────────────────────────────────

export const TAG_COLORS: Record<string, string> = {
  Launch: "bg-emerald-100 text-emerald-700",
  Progress: "bg-sky-100 text-sky-700",
  Question: "bg-amber-100 text-amber-700",
  Idea: "bg-violet-100 text-violet-700",
  Milestone: "bg-primary/10 text-primary",
  Feedback: "bg-rose-100 text-rose-700",
  Story: "bg-pink-100 text-pink-700",
  Resource: "bg-teal-100 text-teal-700",
};

// ── Helpers ───────────────────────────────────────────────────────────────────

export function timeAgo(date: string) {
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

export function Avatar({
  initials, color, url, size = "md",
}: {
  initials: string; color: string; url?: string; size?: "sm" | "md" | "lg";
}) {
  const sz = size === "sm" ? "h-7 w-7 text-xs" : size === "lg" ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm";
  if (url) {
    return (
      <div className={`${sz} rounded-full overflow-hidden shrink-0`}>
        <img src={url} alt={initials} loading="lazy" className="w-full h-full object-cover" />
      </div>
    );
  }
  return (
    <div className={`${sz} ${color} rounded-full flex items-center justify-center text-white font-semibold shrink-0`}>
      {initials}
    </div>
  );
}

// ── SmartVideo ────────────────────────────────────────────────────────────────

const videoMetaCache = new Map<string, { hls_url?: string; thumbnail_url?: string } | null>();

export function SmartVideo({ src, className }: { src: string; className?: string }) {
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

  useEffect(() => {
    if (!src) return;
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

// ── Image Lightbox ─────────────────────────────────────────────────────────────

export function ImageLightbox({
  images, startIndex, onClose,
}: {
  images: string[]; startIndex?: number; onClose: () => void;
}) {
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
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 h-9 w-9 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20 transition-colors z-10"
      >
        <X className="h-5 w-5" />
      </button>
      {images.length > 1 && (
        <>
          <button
            onClick={e => { e.stopPropagation(); prev(); }}
            className="absolute left-4 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center text-white hover:bg-black/80 transition-colors z-10"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            onClick={e => { e.stopPropagation(); next(); }}
            className="absolute right-4 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/60 flex items-center justify-center text-white hover:bg-black/80 transition-colors z-10"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
            {images.map((_, i) => (
              <button
                key={i}
                onClick={e => { e.stopPropagation(); setCurrent(i); }}
                className={`h-1.5 rounded-full transition-all ${i === current ? "w-5 bg-white" : "w-1.5 bg-white/40"}`}
              />
            ))}
          </div>
        </>
      )}
      <img
        src={images[current]}
        alt="Full size"
        className="max-w-full max-h-[90vh] rounded-xl object-contain"
        onClick={e => e.stopPropagation()}
      />
    </div>
  );
}

// ── Image ratio system ─────────────────────────────────────────────────────────

type ImgRatio = "square" | "portrait" | "landscape";

function classifyRatio(w: number, h: number): ImgRatio {
  const r = w / h;
  if (r >= 1.3) return "landscape";
  if (r <= 0.9) return "portrait";
  return "square";
}

const RATIO_STYLE: Record<ImgRatio, string> = {
  portrait: "4/5",
  square: "1/1",
  landscape: "16/9",
};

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

function FeedImage({ src, alt, onClick }: { src: string; alt: string; onClick?: () => void }) {
  const ratio = useImageRatio(src);
  const [loaded, setLoaded] = useState(false);
  const displayRatio = ratio ?? "portrait";

  return (
    <div
      className="relative w-full rounded-xl overflow-hidden bg-muted cursor-pointer select-none"
      style={{ aspectRatio: RATIO_STYLE[displayRatio] }}
      onClick={onClick}
    >
      {ratio === "landscape" && loaded && (
        <img src={src} aria-hidden className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-50 pointer-events-none" />
      )}
      {!loaded && <div className="absolute inset-0 bg-muted animate-pulse" />}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        className={`relative w-full h-full object-cover transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}
      />
      {onClick && loaded && (
        <div className="absolute inset-0 bg-black/0 hover:bg-black/15 transition-colors flex items-center justify-center group pointer-events-none">
          <ZoomIn className="h-7 w-7 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow-lg" />
        </div>
      )}
    </div>
  );
}

// ── Image Carousel (adaptive mosaic) ──────────────────────────────────────────

export function ImageCarousel({ images, onClickIndex }: { images: string[]; onClickIndex: (i: number) => void }) {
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

  const get = (i: number) => aspects[i] ?? 1;
  const shown = images.slice(0, 4);
  const extra = shown.length - 4;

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
        {cell(images[2], 2)}
      </div>
    );
  }

  // 4+ images: 3-image mosaic with +N overlay on slot 3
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

// ── Feed Skeleton ──────────────────────────────────────────────────────────────

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: count }, (_, i) => (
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

// ── Post Card ──────────────────────────────────────────────────────────────────

export const PostCard = memo(function PostCard({
  post, likedPosts, savedPosts,
  onLike, onSave, onComment,
  onDelete, onEdit, onHide, onReport, onShare,
}: {
  post: Post;
  likedPosts: Set<string>;
  savedPosts: Set<string>;
  onLike: (id: string) => void;
  onSave: (id: string) => void;
  onComment: (p: Post) => void;
  onDelete: (id: string) => void;
  onEdit: (p: Post) => void;
  onHide: (id: string) => void;
  onReport: (id: string) => void;
  onShare: (id: string) => void;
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
      <div
        data-post-id={post.id}
        className="rounded-xl border border-border bg-card hover:shadow-sm overflow-hidden"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-3">
          <div
            className={`shrink-0 ${!post.authorDeleted ? "cursor-pointer hover:opacity-80 transition-opacity" : ""}`}
            onClick={goToProfile}
          >
            <Avatar
              initials={post.authorDeleted ? "?" : post.avatar}
              color={post.authorDeleted ? "bg-muted" : post.avatarColor}
              url={post.authorDeleted ? undefined : post.avatarUrl}
            />
          </div>
          <div className="flex-1 min-w-0">
            <span
              className={`inline-flex items-center gap-1 font-semibold text-sm text-left ${post.authorDeleted ? "text-muted-foreground italic" : "text-foreground cursor-pointer hover:underline"}`}
              onClick={goToProfile}
            >
              {post.author}
              {!post.authorDeleted && post.authorRole === "admin" && (
                <span title="Verified" className="shrink-0 h-4 w-4 rounded-full bg-blue-500 inline-flex items-center justify-center">
                  <Check className="h-2.5 w-2.5 text-white stroke-[3]" />
                </span>
              )}
            </span>
            <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
              {!post.authorDeleted && (
                <><MapPin className="h-3 w-3 shrink-0" /> {post.location} · </>
              )}
              {post.time}
            </p>
          </div>
          <span className="text-[10px] text-muted-foreground/70 shrink-0 font-normal">{post.tag}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="h-8 w-8 rounded-full flex items-center justify-center text-muted-foreground hover:bg-muted transition-colors ml-1">
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => onSave(post.id)} className="gap-2">
                {isSaved ? <BookmarkCheck className="h-4 w-4 text-primary" /> : <Bookmark className="h-4 w-4" />}
                {isSaved ? "Saved" : "Save post"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onShare(post.id)} className="gap-2">
                <Share2 className="h-4 w-4" /> Share
              </DropdownMenuItem>
              {post.isOwn ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onEdit(post)} className="gap-2">
                    <Edit3 className="h-4 w-4" /> Edit post
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onDelete(post.id)} className="gap-2 text-destructive focus:text-destructive">
                    <Trash2 className="h-4 w-4" /> Delete post
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onHide(post.id)} className="gap-2">
                    <EyeOff className="h-4 w-4" /> Not interested
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onReport(post.id)} className="gap-2 text-destructive focus:text-destructive">
                    <Flag className="h-4 w-4" /> Report post
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="px-5 pb-3">
          <p className="text-sm text-foreground leading-relaxed break-words">{displayContent}</p>
          {needsReadMore && (
            <button
              onClick={e => { e.stopPropagation(); setExpanded(v => !v); }}
              className="text-xs text-primary font-medium mt-1 hover:opacity-75 transition-opacity"
            >
              {expanded ? "Show less" : "Read more"}
            </button>
          )}
        </div>

        {post.images.length > 0 && (
          <div className="px-5 pb-3">
            <ImageCarousel
              images={post.images}
              onClickIndex={i => setLightbox({ images: post.images, index: i })}
            />
          </div>
        )}

        {post.video && (
          <div className="px-5 pb-3">
            <SmartVideo src={post.video} />
          </div>
        )}

        <div className="flex items-center gap-1 border-t border-border px-3 py-2">
          <button
            onClick={() => onLike(post.id)}
            className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-colors ${isLiked ? "text-rose-500 bg-rose-50" : "text-muted-foreground hover:bg-muted"}`}
          >
            <Heart className={`h-4 w-4 ${isLiked ? "fill-current" : ""}`} /> {post.likes}
          </button>
          <button
            onClick={() => onComment(post)}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg text-muted-foreground hover:bg-muted transition-colors"
          >
            <MessageCircle className="h-4 w-4" /> {post.commentCount}
          </button>
          <button
            onClick={() => onSave(post.id)}
            className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-colors ml-auto ${isSaved ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-muted"}`}
          >
            <Bookmark className={`h-4 w-4 ${isSaved ? "fill-current" : ""}`} />
            <span className="hidden sm:inline">{isSaved ? "Saved" : "Save"}</span>
          </button>
          <button
            onClick={() => onShare(post.id)}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg text-muted-foreground hover:bg-muted transition-colors"
            title="Share"
          >
            <Share2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          startIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </>
  );
}, (prev, next) => {
  return (
    prev.post === next.post &&
    prev.likedPosts.has(prev.post.id) === next.likedPosts.has(next.post.id) &&
    prev.savedPosts.has(prev.post.id) === next.savedPosts.has(next.post.id)
  );
});
