// Water reminders, per PC (the phone will keep its own): an interval after the last glass logged on any device or
// the last reminder, inside the waking hours, never while recording or dictating, and not once today's target is met.

export type WaterSettings = { on: boolean; everyMin: number; from: string; to: string };

export const WATER_CHECK_MS = 60_000;

type Deps = {
  now: () => number;
  settings: () => WaterSettings;
  lastWaterAt: () => number | null;
  todayMl: () => number;
  /** Today's water target, or null without a profile. */
  targetMl: () => number | null;
  /** Recording or dictating. */
  busy: () => boolean;
  show: (text: string) => void;
  timers: { setInterval: typeof setInterval; clearInterval: typeof clearInterval };
};

const litres = (ml: number) => (Math.round(ml / 100) / 10).toFixed(1);

/** "Time for water · 1.3 / 2.5 L", or the nudge alone without a target. */
export function waterText(todayMl: number, targetMl: number | null): string {
  return targetMl ? `Time for water · ${litres(todayMl)} / ${litres(targetMl)} L` : 'Time for water';
}

/** 'HH:MM' today, in ms (local). */
const todayAt = (now: number, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};

export class WaterReminders {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastShown: number | null = null;

  constructor(private readonly d: Deps) {}

  start(): void {
    this.timer ??= this.d.timers.setInterval(() => void this.check(), WATER_CHECK_MS);
  }

  stop(): void {
    if (this.timer) this.d.timers.clearInterval(this.timer);
    this.timer = null;
  }

  /** Shows the reminder when it's due; whether it did. */
  check(): boolean {
    const s = this.d.settings();
    const now = this.d.now();
    const from = todayAt(now, s.from);
    if (!s.on || now < from || now >= todayAt(now, s.to) || this.d.busy()) return false;
    const target = this.d.targetMl();
    const today = this.d.todayMl();
    if (target !== null && today >= target) return false;
    const since = Math.max(from, this.d.lastWaterAt() ?? 0, this.lastShown ?? 0);
    if (now - since < s.everyMin * 60_000) return false;
    this.lastShown = now;
    this.d.show(waterText(today, target));
    return true;
  }
}
