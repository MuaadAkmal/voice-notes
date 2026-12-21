import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, BookmarkX, ChevronDown, ChevronUp, ExternalLink, FilePlus, FileText, Loader2, Play, Repeat, Volume2, VolumeX, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { Reel, ReelAccountView, ReelCategory, ReelVideo } from '../../../shared/channels';
import { nextSpeed, readSpeed, shouldSkip } from '../../../shared/reels/feed';
import { viewPartition } from '../../../shared/reels/instagram-view';
import { reelThumbUrl } from '../../../shared/reels/thumb-url';
import { InstagramView, type InstagramViewHandle } from './InstagramView';

const api = window.dashboardApi;
const MUTED_KEY = 'reels.muted';
const SPEED_KEY = 'reels.speed';
const LOOP_KEY = 'reels.loop';
// One wheel gesture (a notch, or a trackpad swipe's burst of events) moves one reel.
const WHEEL_STEP = 30;
const WHEEL_LOCK_MS = 450;
// A reel on screen this long counts as watched.
const WATCHED_AFTER_MS = 3000;

type Props = {
  /** The reels in feed order (the tab as it was when the feed opened, with their latest details). */
  reels: Reel[];
  activeId: string | null;
  onActive: (id: string) => void;
  categories: ReelCategory[];
  onMove: (id: string, categoryId: string) => void;
  onOpenExternal: (r: Reel) => void;
  /** Unsave the reel on Instagram (offered when a signed-in account here saved it). */
  onUnsave: (r: Reel) => void;
  /** On demand only: the transcript shows in the side panel once it's back. */
  onTranscribe: (r: Reel) => void;
  onMakePage: (r: Reel) => void;
  /** Pages made from reels (reel id → page id): Make a page turns into Open page. */
  madePages: Record<string, string>;
  onOpenPage: (pageId: string) => void;
  /** The reel stayed on screen a few seconds (only asked for reels not watched yet). */
  onWatched: (r: Reel) => void;
  /** Reels being transcribed or made into a page right now. */
  working: Set<string>;
  onClose: () => void;
  /** Signed-in Instagram accounts: licensed reels play on Instagram's page in one of their sessions. */
  accounts: ReelAccountView[];
  onSignIn: () => void;
};

const readMuted = () => {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
};

const readStoredSpeed = () => {
  try {
    return readSpeed(localStorage.getItem(SPEED_KEY));
  } catch {
    return 1;
  }
};

const readLoop = () => {
  try {
    return localStorage.getItem(LOOP_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Instagram-style feed: one reel per screen, the wheel or arrow keys step through them, and a reel that ends
 * starts the next by default (passing over ones deleted from Instagram), or repeats in loop mode.
 * Licensed-music reels play on Instagram's own page.
 * It keeps playing behind other windows.
 */
export function ReelFeed({ reels, activeId, onActive, categories, onMove, onOpenExternal, onUnsave, onTranscribe, onMakePage, madePages, onOpenPage, onWatched, working, onClose, accounts, onSignIn }: Props) {
  const open = activeId !== null;
  const at = Math.max(0, reels.findIndex((r) => r.id === activeId));
  const reel = open ? reels[at] : undefined;
  const [videos, setVideos] = useState<Record<string, ReelVideo | 'loading'>>({});
  const [arrivedBy, setArrivedBy] = useState<'auto' | 'user'>('user');
  const [muted, setMuted] = useState(readMuted);
  const [loop, setLoop] = useState(readLoop);
  // 1×, 1.5× or 2×, for every reel (remembered for next time).
  const [speed, setSpeed] = useState(readStoredSpeed);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const instagramRef = useRef<InstagramViewHandle | null>(null);
  const wheelLock = useRef(0);

  const go = useCallback(
    (i: number, by: 'auto' | 'user') => {
      const next = reels[i];
      if (!next) return;
      setArrivedBy(by);
      setPaused(false);
      setProgress(0);
      onActive(next.id);
    },
    [reels, onActive],
  );

  // The main process keeps the dashboard running at full speed only while the feed is up.
  useEffect(() => {
    if (!open) return;
    void api.reelsFeedOpen(true);
    return () => void api.reelsFeedOpen(false);
  }, [open]);

  const load = useCallback((r: Reel | undefined, force = false) => {
    if (!r) return;
    setVideos((v) => {
      if (!force && v[r.shortcode] !== undefined) return v;
      api.reelsVideo(r.shortcode).then(
        (video) => setVideos((w) => ({ ...w, [r.shortcode]: video })),
        () => setVideos((w) => ({ ...w, [r.shortcode]: { kind: 'error' } })),
      );
      return { ...v, [r.shortcode]: 'loading' };
    });
  }, []);

  // This reel's link, and the next one's ahead of time so it starts at once.
  useEffect(() => {
    if (!open) return;
    load(reels[at]);
    load(reels[at + 1]);
  }, [open, at, reels, load]);

  const video = reel ? videos[reel.shortcode] : undefined;
  // Arrived here because the last one ended, and this one has nothing to play: on to the next.
  useEffect(() => {
    if (!video || video === 'loading') return;
    if (shouldSkip(video, arrivedBy) && at < reels.length - 1) go(at + 1, 'auto');
  }, [video, arrivedBy, at, reels.length, go]);

  useEffect(() => setFailed(null), [activeId]);

  // A few seconds on screen marks it watched (once).
  const watched = useRef(onWatched);
  watched.current = onWatched;
  const unwatched = reel !== undefined && reel.watchedAt === null;
  useEffect(() => {
    if (!reel || !unwatched) return;
    const timer = setTimeout(() => watched.current(reel), WATCHED_AFTER_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per reel shown, not on every detail change
  }, [reel?.id, unwatched]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      try {
        localStorage.setItem(MUTED_KEY, m ? '0' : '1');
      } catch {
        // Only remembered for next time; the switch still works.
      }
      return !m;
    });
  }, []);
  const cycleSpeed = useCallback(() => {
    setSpeed((s) => {
      const next = nextSpeed(s);
      try {
        localStorage.setItem(SPEED_KEY, String(next));
      } catch {
        // Only remembered for next time; the button still works.
      }
      return next;
    });
  }, []);
  const toggleLoop = () => {
    const next = !loop;
    setLoop(next);
    if (next && videoRef.current?.ended) {
      void videoRef.current.play().catch(() => undefined);
    }
    try {
      localStorage.setItem(LOOP_KEY, next ? '1' : '0');
    } catch {
      // The playback mode still works without storage.
    }
  };
  // The reel playing now takes a new speed at once; the next ones as they load.
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed, activeId]);
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return instagramRef.current?.toggle();
    if (v.paused) void v.play().catch(() => undefined);
    else v.pause();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // An open category list takes the arrow keys, and a confirmation (unsave) takes them all.
      if (document.querySelector('[role="listbox"], [role="alertdialog"]')) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') go(at + 1, 'user');
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') go(at - 1, 'user');
      else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) togglePlay();
      else if (e.key === 'm' || e.key === 'M') toggleMute();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, at, go, togglePlay, toggleMute]);

  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < WHEEL_STEP || e.timeStamp - wheelLock.current < WHEEL_LOCK_MS) return;
    wheelLock.current = e.timeStamp;
    go(at + (e.deltaY > 0 ? 1 : -1), 'user');
  };

  const savedOn = reel ? new Date(reel.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        data-testid="reel-player"
        showCloseButton={false}
        aria-describedby={undefined}
        className="left-0 top-0 h-screen w-screen max-w-none translate-x-0 translate-y-0 gap-0 rounded-none border-0 bg-black p-0 text-white sm:max-w-none"
      >
        {reel && (
          <div className="grid h-screen min-h-0 grid-cols-1 md:grid-cols-[1fr_360px]">
            <div className="relative min-h-0 overflow-hidden" onWheel={onWheel}>
              {/* Only this reel and its neighbours exist; the rest are a stack of transforms away. */}
              {[at - 1, at, at + 1].map((i) => {
                const r = reels[i];
                if (!r) return null;
                return (
                  <div
                    key={r.id}
                    className="absolute inset-0 flex items-center justify-center transition-transform duration-300 ease-out"
                    style={{ transform: `translateY(${(i - at) * 100}%)` }}
                    aria-hidden={i !== at}
                  >
                    <Stage
                      reel={r}
                      active={i === at}
                      video={videos[r.shortcode]}
                      muted={muted}
                      loop={loop}
                      rate={speed}
                      failed={failed === r.id}
                      videoRef={i === at ? videoRef : undefined}
                      instagramRef={i === at ? instagramRef : undefined}
                      partition={viewPartition(r.accounts, accounts)}
                      offerSignIn={!accounts.some((a) => a.signedIn)}
                      onSignIn={onSignIn}
                      onEnded={() => (at < reels.length - 1 ? go(at + 1, 'auto') : setPaused(true))}
                      onError={() => setFailed(r.id)}
                      onRetry={() => {
                        setFailed(null);
                        load(r, true);
                      }}
                      onPlayState={setPaused}
                      onProgress={setProgress}
                      onToggle={togglePlay}
                      onOpenExternal={() => onOpenExternal(r)}
                    />
                  </div>
                );
              })}
              {paused && video !== undefined && video !== 'loading' && video.kind === 'ok' && failed !== reel.id && (
                <button type="button" aria-label="Play" onClick={togglePlay} className="absolute left-1/2 top-1/2 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/50">
                  <Play className="h-8 w-8 fill-white" />
                </button>
              )}
              <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                <div className="h-full bg-white" style={{ width: `${progress * 100}%` }} />
              </div>
              <div className="absolute right-3 top-3 flex gap-2">
                <button
                  type="button"
                  aria-label="Loop video"
                  aria-pressed={loop}
                  title={loop ? 'Switch to auto-scroll' : 'Loop this reel'}
                  onClick={toggleLoop}
                  className={cn('flex h-10 items-center gap-2 rounded-full px-3 text-sm font-medium hover:bg-black/70 hover:text-white', loop ? 'bg-white text-black' : 'bg-black/50 text-white')}
                >
                  {loop ? <Repeat className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  {loop ? 'Loop' : 'Auto-scroll'}
                </button>
                <button
                  type="button"
                  aria-label={`Playback speed ${speed}×`}
                  title="Playback speed"
                  onClick={cycleSpeed}
                  className="grid h-10 min-w-10 place-items-center rounded-full bg-black/50 px-2 text-sm font-medium tabular-nums text-white hover:bg-black/70"
                >
                  {speed}×
                </button>
                <RoundButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
                  {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                </RoundButton>
                <RoundButton label="Close" onClick={onClose}>
                  <X className="h-5 w-5" />
                </RoundButton>
              </div>
              <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col gap-2">
                <RoundButton label="Previous reel" disabled={at === 0} onClick={() => go(at - 1, 'user')}>
                  <ChevronUp className="h-5 w-5" />
                </RoundButton>
                <RoundButton label="Next reel" disabled={at >= reels.length - 1} onClick={() => go(at + 1, 'user')}>
                  <ChevronDown className="h-5 w-5" />
                </RoundButton>
              </div>
              <span className="absolute left-3 top-3 rounded-full bg-black/50 px-2 py-0.5 text-xs tabular-nums text-white/80">
                {at + 1} / {reels.length}
              </span>
            </div>

            <div className="hidden min-h-0 flex-col gap-4 overflow-y-auto border-l border-white/10 bg-neutral-950 p-5 md:flex">
              <div>
                <DialogTitle className="text-base text-white">{reel.creator ? `@${reel.creator}` : 'Saved reel'}</DialogTitle>
                <DialogDescription className="text-white/60">{[reel.creatorName, `Saved ${savedOn}`].filter(Boolean).join(' · ')}</DialogDescription>
              </div>
              {reel.caption && <p className="whitespace-pre-wrap break-words text-sm text-white/90">{reel.caption}</p>}
              {reel.hashtags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {reel.hashtags.map((t) => (
                    <span key={t} className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/70">
                      #{t}
                    </span>
                  ))}
                </div>
              )}
              {reel.transcript !== null ? (
                <section data-testid="reel-transcript" className="rounded-lg bg-white/5 p-3">
                  <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-white/50">Transcript</h3>
                  <p className="whitespace-pre-wrap break-words text-sm text-white/90">{reel.transcript || 'No speech.'}</p>
                </section>
              ) : (
                working.has(reel.id) && (
                  <p className="flex items-center gap-2 text-sm text-white/60">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Transcribing…
                  </p>
                )
              )}
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                <Select value={reel.categoryId} onValueChange={(c) => onMove(reel.id, c)}>
                  <SelectTrigger aria-label="Category" className="w-44 border-white/20 bg-transparent text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => onOpenExternal(reel)}>
                  <ExternalLink className="h-4 w-4" />
                  Open on Instagram
                </Button>
                {reel.transcript === null && reel.media !== 'image' && (
                  <Button
                    variant="outline"
                    className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"
                    disabled={working.has(reel.id)}
                    onClick={() => onTranscribe(reel)}
                  >
                    <AudioLines className="h-4 w-4" />
                    Transcribe
                  </Button>
                )}
                {madePages[reel.id] ? (
                  <Button
                    variant="outline"
                    className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"
                    onClick={() => onOpenPage(madePages[reel.id])}
                  >
                    <FileText className="h-4 w-4" />
                    Open page
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"
                    disabled={working.has(reel.id)}
                    onClick={() => onMakePage(reel)}
                  >
                    <FilePlus className="h-4 w-4" />
                    Make a page
                  </Button>
                )}
                {reel.accounts.length > 0 && (
                  <Button variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => onUnsave(reel)}>
                    <BookmarkX className="h-4 w-4" />
                    Unsave on Instagram
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoundButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-10 w-10 place-items-center rounded-full bg-black/50 text-white hover:bg-black/70 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/** One reel's screen: its video, or its thumbnail with why it doesn't play here. */
function Stage({
  reel,
  active,
  video,
  muted,
  loop,
  rate,
  failed,
  videoRef,
  instagramRef,
  partition,
  offerSignIn,
  onSignIn,
  onEnded,
  onError,
  onRetry,
  onPlayState,
  onProgress,
  onToggle,
  onOpenExternal,
}: {
  reel: Reel;
  active: boolean;
  video: ReelVideo | 'loading' | undefined;
  muted: boolean;
  loop: boolean;
  rate: number;
  failed: boolean;
  videoRef?: React.Ref<HTMLVideoElement>;
  instagramRef?: React.Ref<InstagramViewHandle>;
  partition: string;
  offerSignIn: boolean;
  onSignIn: () => void;
  onEnded: () => void;
  onError: () => void;
  onRetry: () => void;
  onPlayState: (paused: boolean) => void;
  onProgress: (fraction: number) => void;
  onToggle: () => void;
  onOpenExternal: () => void;
}) {
  const poster = reel.thumb === 'ready' ? reelThumbUrl(reel.shortcode) : undefined;
  const playable = active && video !== undefined && video !== 'loading' && video.kind === 'ok';
  // Licensed music: no file to play, so Instagram's own reel page plays it.
  const onInstagram = active && video !== undefined && video !== 'loading' && video.kind === 'none';
  const note =
    video === undefined || video === 'loading'
      ? null
      : failed || video.kind === 'error'
        ? "Couldn't load this reel."
        : video.kind === 'offline'
          ? "You're offline."
          : video.kind === 'gone'
            ? 'This reel is no longer on Instagram.'
            : null;

  return (
    <div className="relative flex aspect-[9/16] h-full max-w-full items-center justify-center overflow-hidden bg-neutral-900">
      {poster && !playable && <img src={poster} alt="" className="absolute inset-0 h-full w-full object-cover opacity-60 blur-[1px]" />}
      {playable && (
        <video
          ref={videoRef}
          src={video.url}
          poster={poster}
          autoPlay
          playsInline
          muted={muted}
          loop={loop}
          onLoadedMetadata={(e) => (e.currentTarget.playbackRate = rate)}
          onClick={onToggle}
          onEnded={onEnded}
          onError={onError}
          onPlay={() => onPlayState(false)}
          onPause={(e) => !e.currentTarget.ended && onPlayState(true)}
          onTimeUpdate={(e) => e.currentTarget.duration && onProgress(e.currentTarget.currentTime / e.currentTarget.duration)}
          className={cn('h-full w-full object-contain', failed && 'invisible')}
        />
      )}
      {onInstagram && (
        <InstagramView
          key={`${reel.shortcode}:${partition}`}
          ref={instagramRef}
          shortcode={reel.shortcode}
          partition={partition}
          muted={muted}
          loop={loop}
          rate={rate}
          onEnded={onEnded}
          onPlayState={onPlayState}
          onProgress={onProgress}
          onToggle={onToggle}
        />
      )}
      {onInstagram && offerSignIn && (
        <Button size="sm" variant="secondary" className="absolute bottom-24 left-1/2 -translate-x-1/2 md:bottom-6" onClick={onSignIn}>
          Sign in to Instagram (optional)
        </Button>
      )}
      {active && (video === undefined || video === 'loading') && <Loader2 aria-label="Loading reel" className="absolute h-8 w-8 animate-spin text-white/80" />}
      {active && note && (
        <div className="absolute inset-x-6 top-1/2 flex -translate-y-1/2 flex-col items-center gap-3 rounded-xl bg-black/70 p-5 text-center text-sm">
          <p>{note}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {(failed || (video !== undefined && video !== 'loading' && (video.kind === 'error' || video.kind === 'offline'))) && (
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Try again
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={onOpenExternal}>
              <ExternalLink className="h-4 w-4" />
              Open on Instagram
            </Button>
          </div>
        </div>
      )}
      {/* Narrow windows have no side panel: who posted it, over the video. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-4 pt-12 text-sm md:hidden">
        <p className="font-medium">{reel.creator ? `@${reel.creator}` : 'Saved reel'}</p>
        {reel.caption && <p className="line-clamp-2 text-white/80">{reel.caption}</p>}
      </div>
    </div>
  );
}
