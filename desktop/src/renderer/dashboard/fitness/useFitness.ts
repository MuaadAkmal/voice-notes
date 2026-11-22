import { useCallback, useEffect, useState } from 'react';
import type { FitnessDay, FitnessWeekDay } from '../../../shared/channels';

const api = window.dashboardApi;

/** One day's fitness view and its week, reloaded when anything changes (here or synced) and on focus. */
export function useFitness(day: string) {
  const [data, setData] = useState<FitnessDay | null>(null);
  const [week, setWeek] = useState<FitnessWeekDay[]>([]);

  const reload = useCallback(() => {
    void api.fitnessDay(day).then(setData);
    void api.fitnessWeek(day).then(setWeek);
  }, [day]);

  useEffect(() => {
    reload();
    const off = api.onFitnessChanged(reload);
    window.addEventListener('focus', reload);
    return () => {
      off();
      window.removeEventListener('focus', reload);
    };
  }, [reload]);

  return { data, week, reload };
}

/** Today as 'YYYY-MM-DD' (local). */
export const today = () => dayOf(Date.now());

export function dayOf(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The day `n` days from `day`. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayOf(new Date(y, m - 1, d + n, 12).getTime());
}
