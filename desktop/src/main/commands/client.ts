import type { RemindRequest, RemindResponse, ResolveRequest, ResolveResponse } from '../../shared/commands/protocol';
import type { FoodItem } from '../../shared/fitness/food';
import { AuthExpired, NotSignedIn, Offline } from '../sync/http-server';

// The app's side of the `commands` Edge Function (voice to lists). Only main calls it, with the
// app's own sign-in token; the Groq key never leaves the function.

/** The account sent its commands for today. */
export class LimitReached extends Error {
  constructor() {
    super('Daily limit reached');
  }
}

/** The account's plan doesn't include this (meal estimates: Standard and Pro). */
export class NeedsPaidPlan extends Error {
  constructor() {
    super('Meal estimates are on the Standard and Pro plans');
  }
}

/** The server doesn't have this route yet (deployed before it): wait, it isn't a failure. */
export class NotAvailableYet extends Error {
  constructor() {
    super('Meal estimates are not available yet');
  }
}

type Deps = {
  baseUrl: string; // the Supabase project URL
  apiKey: string; // publishable key
  /** The current access token of the app's own sign-in; null when signed out. */
  getToken(): Promise<string | null>;
  fetch: typeof fetch;
  timeoutMs?: number;
};

export class CommandsClient {
  constructor(private readonly d: Deps) {}

  resolve(req: ResolveRequest): Promise<ResolveResponse> {
    return this.post('resolve', req);
  }

  /** When a reminder is due, for a time the app couldn't read itself. */
  remind(req: RemindRequest): Promise<RemindResponse> {
    return this.post('remind', req);
  }

  /** Dictated text cleaned up; null means keep the transcript. */
  polish(text: string, o: { signal: AbortSignal; timeoutMs: number }): Promise<{ text: string | null }> {
    return this.post('polish', { text }, o);
  }

  /** A short title for a voice note's transcript; null means keep the note's own. */
  title(text: string): Promise<{ title: string | null }> {
    return this.post('title', { text }, { signal: new AbortController().signal, timeoutMs: 10_000 });
  }

  /** A typed meal as measured items with kcal and macros ([] when it isn't food). Standard and Pro only. */
  nutrition(text: string): Promise<{ items: FoodItem[] }> {
    return this.post('nutrition', { text }, { signal: new AbortController().signal, timeoutMs: 20_000 });
  }

  private async post<T>(route: 'resolve' | 'remind' | 'polish' | 'title' | 'nutrition', req: unknown, o?: { signal: AbortSignal; timeoutMs: number }): Promise<T> {
    const token = await this.d.getToken();
    if (!token) throw new NotSignedIn();
    let res: Response;
    try {
      res = await this.d.fetch(`${this.d.baseUrl}/functions/v1/commands/${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, apikey: this.d.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(req),
        signal: o ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(this.d.timeoutMs ?? 20_000),
      });
    } catch {
      throw new Offline();
    }
    if (res.status === 401) throw new AuthExpired();
    if (res.status === 429) throw new LimitReached();
    if (res.status === 403) throw new NeedsPaidPlan();
    if (res.status === 404) throw new NotAvailableYet();
    if (!res.ok) throw new Error('The lists server had a problem');
    try {
      return (await res.json()) as T;
    } catch {
      throw new Error('The lists server had a problem'); // a captive portal or proxy page
    }
  }
}
