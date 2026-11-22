import { expect, it } from 'vitest';
import { type WaterSettings, WaterReminders, waterText } from '../../../src/main/fitness/water';

const at = (h: number, m = 0) => new Date(2026, 10, 22, h, m).getTime();
const ON: WaterSettings = { on: true, everyMin: 60, from: '09:00', to: '21:00' };

function setup(o: { now: number; last?: number | null; todayMl?: number; target?: number | null; busy?: boolean; settings?: Partial<WaterSettings> }) {
  const shown: string[] = [];
  let now = o.now;
  let last = o.last ?? null;
  const w = new WaterReminders({
    now: () => now,
    settings: () => ({ ...ON, ...o.settings }),
    lastWaterAt: () => last,
    todayMl: () => o.todayMl ?? 0,
    targetMl: () => (o.target === undefined ? 2500 : o.target),
    busy: () => o.busy ?? false,
    show: (text) => shown.push(text),
    timers: { setInterval, clearInterval },
  });
  return { w, shown, set: (t: number) => void (now = t), drank: (t: number) => void (last = t) };
}

it('reminds an interval after the last glass, and not again until another interval has passed', () => {
  const { w, shown, set } = setup({ now: at(10), last: at(9), todayMl: 250 });
  expect(w.check()).toBe(true);
  expect(shown).toEqual(['Time for water · 0.3 / 2.5 L']);
  set(at(10, 30));
  expect(w.check()).toBe(false); // the reminder restarts the interval too
  set(at(11));
  expect(w.check()).toBe(true);
});

it('the first reminder of the day comes an interval after the waking hours start', () => {
  expect(setup({ now: at(9, 59) }).w.check()).toBe(false);
  expect(setup({ now: at(10) }).w.check()).toBe(true);
});

it('a glass logged on any device pushes the next reminder', () => {
  const { w, set, drank } = setup({ now: at(10), last: at(9) });
  drank(at(10, 30));
  set(at(11));
  expect(w.check()).toBe(false);
  set(at(11, 30));
  expect(w.check()).toBe(true);
});

it('never outside the waking hours, while recording or dictating, once the target is met, or switched off', () => {
  expect(setup({ now: at(22), last: at(19) }).w.check()).toBe(false);
  expect(setup({ now: at(7), last: null }).w.check()).toBe(false);
  expect(setup({ now: at(12), last: at(9), busy: true }).w.check()).toBe(false);
  expect(setup({ now: at(12), last: at(9), todayMl: 2500 }).w.check()).toBe(false);
  expect(setup({ now: at(12), last: at(9), settings: { on: false } }).w.check()).toBe(false);
});

it('says the day so far, or only the nudge without a target', () => {
  expect(waterText(1250, 2500)).toBe('Time for water · 1.3 / 2.5 L');
  expect(waterText(0, null)).toBe('Time for water');
});
