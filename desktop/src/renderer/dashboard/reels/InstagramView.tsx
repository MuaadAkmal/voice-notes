import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { loopedBack } from '../../../shared/reels/feed';
import { instagramReelUrl } from '../../../shared/reels/instagram-view';

const POLL_MS = 500;
// The page's reel is its biggest <video> (suggestions further down are smaller).
const MAIN_VIDEO = `[...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]`;
const READ = `(() => { const v = ${MAIN_VIDEO}; return v ? { t: v.currentTime, d: v.duration || 0, paused: v.paused, ended: v.ended } : null; })()`;
const PLAY = `(() => { const v = ${MAIN_VIDEO}; if (v) v.play().catch(() => {}); })()`;
const PAUSE = `(() => { const v = ${MAIN_VIDEO}; if (v) v.pause(); })()`;
const REPLAY = `(() => { const v = ${MAIN_VIDEO}; if (v && v.ended) { v.currentTime = 0; v.play().catch(() => {}); } })()`;
// Set on every poll: Instagram's page may put a new <video> in, or set its speed back.
const RATE = (rate: number) => `(() => { const v = ${MAIN_VIDEO}; if (v && v.playbackRate !== ${rate}) v.playbackRate = ${rate}; })()`;

type Webview = HTMLElement & { executeJavaScript(code: string): Promise<unknown>; setAudioMuted(muted: boolean): void };
type State = { t: number; d: number; paused: boolean; ended: boolean } | null;

export type InstagramViewHandle = { toggle(): void };

type Props = {
  shortcode: string;
  partition: string;
  muted: boolean;
  loop: boolean;
  /** Playback speed (1, 1.5 or 2). */
  rate: number;
  onEnded: () => void;
  onPlayState: (paused: boolean) => void;
  onProgress: (fraction: number) => void;
  onToggle: () => void;
};

/**
 * A licensed-music reel on Instagram's own reel page (main allows only that page, in an Instagram session). A clear
 * layer over it keeps the wheel, keys and clicks with the feed; Instagram's loops count as the end in auto-scroll mode.
 */
export const InstagramView = forwardRef<InstagramViewHandle, Props>(function InstagramView(
  { shortcode, partition, muted, loop, rate, onEnded, onPlayState, onProgress, onToggle },
  handle,
) {
  const ref = useRef<Webview | null>(null);
  const [ready, setReady] = useState(false);
  const paused = useRef(false);
  const latest = useRef({ onEnded, onPlayState, onProgress, rate, loop });
  latest.current = { onEnded, onPlayState, onProgress, rate, loop };

  const run = (code: string) => (ref.current && ready ? ref.current.executeJavaScript(code).catch(() => null) : Promise.resolve(null));
  useImperativeHandle(handle, () => ({ toggle: () => void run(paused.current ? PLAY : PAUSE) }), [ready]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onReady = () => setReady(true);
    el.addEventListener('dom-ready', onReady);
    return () => el.removeEventListener('dom-ready', onReady);
  }, []);

  useEffect(() => {
    if (ready) ref.current?.setAudioMuted(muted);
  }, [ready, muted]);

  useEffect(() => {
    if (!ready) return;
    let last = 0;
    let done = false;
    const timer = setInterval(async () => {
      const s = (await run(READ)) as State;
      if (!s) return;
      if (latest.current.loop) done = false;
      if (done) return;
      void run(RATE(latest.current.rate));
      if (s.paused !== paused.current) {
        paused.current = s.paused;
        latest.current.onPlayState(s.paused);
      }
      if (s.d) latest.current.onProgress(Math.min(1, s.t / s.d));
      if (latest.current.loop) {
        if (s.ended) void run(REPLAY);
      } else if (s.ended || loopedBack(last, s.t, s.d)) {
        done = true;
        latest.current.onEnded();
      }
      last = s.t;
    }, POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  return (
    <div className="absolute inset-0">
      <webview ref={ref as never} src={instagramReelUrl(shortcode)} partition={partition} data-testid="instagram-view" className="h-full w-full" />
      <div aria-hidden className="absolute inset-0" onClick={onToggle} />
    </div>
  );
});
