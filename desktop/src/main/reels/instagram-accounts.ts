import type { ImportSummary, ReelAccount, ReelAccountView, ReelFetchResult, ReelUnsaveResult } from '../../shared/channels';
import {
  fetchCollections,
  fetchSaved,
  mediaIdOf,
  posterFromInfo,
  SELF_PATH,
  UNKNOWN_USERNAME,
  usernameFromSelf,
  videoFromInfo,
  type IgCollection,
  type IgResponse,
  type UnsaveOutcome,
} from '../../shared/reels/instagram';
import type { ReelStore } from '../store/reel-store';
import { isReelVideoUrl } from './video-cache';

/** Instagram itself, per session partition: real windows in the app (instagram-session.ts), a stand-in under test. */
export type InstagramSide = {
  /** Instagram's login page; who signed in, or null when the window was closed first. */
  signIn(partition: string): Promise<{ igUserId: string; username: string } | null>;
  signedIn(partition: string): Promise<boolean>;
  clear(partition: string): Promise<void>;
  /** Presses Instagram's own unsave button on the post, in this session. */
  unsave(partition: string, shortcode: string): Promise<UnsaveOutcome>;
  /** The collections on the account's Saved page ([] when it can't be read). */
  collections(partition: string): Promise<IgCollection[]>;
  /** Makes API requests the way instagram.com's own pages do, in this session. */
  client(partition: string): { get(path: string): Promise<IgResponse>; close(): void };
};

type Deps = {
  store: ReelStore;
  side: InstagramSide;
  newId(): string;
  autoSort(): boolean;
  changed(): void;
  /** New reels came in: their thumbnails can start. */
  imported(): void;
  progress(p: { accountId: string; found: number }): void;
  wait(): Promise<void>;
  now(): number;
};

const empty = (): ImportSummary => ({ added: 0, sorted: 0, toOther: 0, alreadyHere: 0 });

/** The Reels tab's Instagram accounts: signing in and out, and fetching what each one saved. */
export function createInstagramAccounts(d: Deps) {
  const running = new Map<string, Promise<ReelFetchResult>>();

  const run = async (account: ReelAccount, partition: string): Promise<ReelFetchResult> => {
    const summary = empty();
    let found = 0;
    const client = d.side.client(partition);
    try {
      if (account.username === UNKNOWN_USERNAME) {
        const name = usernameFromSelf((await client.get(SELF_PATH).catch(() => null))?.json);
        if (name) {
          d.store.setUsername(account.id, name);
          account = { ...account, username: name };
          d.changed();
        }
      }
      const incremental = account.fetchedAt !== null;
      const outcome = await fetchSaved({
        get: (p) => client.get(p),
        wait: d.wait,
        known: (codes) => d.store.allSavedBy(account.id, codes),
        onPage: (posts) => {
          const s = d.store.import(posts, new Map(), d.autoSort());
          summary.added += s.added;
          summary.sorted += s.sorted;
          summary.toOther += s.toOther;
          summary.alreadyHere += s.alreadyHere;
          d.store.addSaves(account.id, posts.map((p) => p.shortcode));
          found += posts.length;
          d.changed();
          if (s.added) d.imported();
          d.progress({ accountId: account.id, found });
        },
        incremental,
        now: d.now,
      });
      let fromCollections = { created: [] as string[], moved: 0 };
      if (outcome.kind === 'done') {
        // Every fetch: each collection is read until a page already recorded in it, then becomes a category.
        const collections = await fetchCollections(
          await d.side.collections(partition).catch(() => []),
          (p) => client.get(p),
          d.wait,
          (name, codes) => d.store.allInCollection(name, codes),
        );
        fromCollections = d.store.applyCollections(collections);
        d.store.markFetched(account.id);
        d.changed();
      }
      return { ...outcome, summary, username: account.username, fromCollections };
    } finally {
      client.close();
    }
  };

  return {
    async views(): Promise<ReelAccountView[]> {
      return Promise.all(
        d.store.accounts().map(async (a) => {
          const partition = d.store.partitionOf(a.id)!;
          return { ...a, partition, signedIn: await d.side.signedIn(partition) };
        }),
      );
    },

    async signIn(): Promise<ReelAccount | null> {
      const partition = `persist:ig-${d.newId()}`;
      const who = await d.side.signIn(partition);
      if (!who) {
        await d.side.clear(partition);
        return null;
      }
      const { account, replacedPartition } = d.store.addAccount(who.igUserId, who.username, partition);
      if (replacedPartition) await d.side.clear(replacedPartition);
      d.changed();
      return account;
    },

    async signOut(id: string): Promise<void> {
      const partition = d.store.removeAccount(id);
      if (partition) await d.side.clear(partition);
      d.changed();
    },

    /**
     * A reel's video file as Instagram's site plays it, signed in: licensed-music reels have none on the public
     * embed page. Asked of an account that saved it, else any signed-in one; null when none can say.
     */
    async video(shortcode: string): Promise<string | null> {
      const url = videoFromInfo(await this.info(shortcode));
      return url && isReelVideoUrl(url) ? url : null;
    },

    /**
     * A reel's cover image the same way, for a thumbnail the public embed page doesn't give; null when none can say,
     * 'rate-limited' when Instagram asked to slow down.
     */
    async poster(shortcode: string): Promise<{ url: string; media: 'video' | 'image' } | 'rate-limited' | null> {
      const res = await this.ask(shortcode);
      if (res?.status === 429) return 'rate-limited';
      const poster = posterFromInfo(res?.status === 200 ? res.json : null);
      return poster && isReelVideoUrl(poster.url) ? poster : null;
    },

    /** The post's media info from a signed-in account (one that saved it first), or null. */
    async info(shortcode: string): Promise<unknown> {
      const res = await this.ask(shortcode);
      return res?.status === 200 ? res.json : null;
    },

    /** Media info's answer from a signed-in account (one that saved it first); null with no account or a failed request. */
    async ask(shortcode: string): Promise<IgResponse | null> {
      const savers = d.store.saversOf(shortcode);
      const accounts = (await this.views()).filter((a) => a.signedIn);
      const account = accounts.find((a) => savers.includes(a.id)) ?? accounts[0];
      if (!account) return null;
      const client = d.side.client(account.partition);
      try {
        return await client.get(`/api/v1/media/${mediaIdOf(shortcode)}/info/`);
      } catch {
        return null;
      } finally {
        client.close();
      }
    },

    /**
     * Unsaves these reels on Instagram, on every signed-in account that saved each, one press at a time with a
     * pause between. A reel unsaved everywhere leaves the app too (later fetches skip it); one still saved
     * somewhere (signed out, a failed press, or no account here saved it) stays.
     */
    async unsave(ids: string[]): Promise<ReelUnsaveResult> {
      const wanted = new Set(ids);
      const reels = d.store.list().filter((r) => wanted.has(r.id));
      const views = await this.views();
      const result: ReelUnsaveResult = { unsaved: 0, stillSaved: 0, signInAgain: [] };
      const signInAgain = (username: string) => {
        if (!result.signInAgain.includes(username)) result.signInAgain.push(username);
      };
      const gone: string[] = [];
      let pressed = 0;
      for (const r of reels) {
        let everywhere = r.accounts.length > 0;
        for (const accountId of r.accounts) {
          const account = views.find((v) => v.id === accountId);
          if (!account?.signedIn) {
            everywhere = false;
            if (account) signInAgain(account.username);
            continue;
          }
          if (pressed++) await d.wait();
          const outcome = await d.side.unsave(account.partition, r.shortcode).catch((): UnsaveOutcome => 'failed');
          if (outcome === 'unsaved' || outcome === 'not-saved') d.store.removeSave(accountId, r.shortcode);
          else {
            everywhere = false;
            if (outcome === 'signed-out') signInAgain(account.username);
          }
        }
        if (everywhere) gone.push(r.id);
        else result.stillSaved++;
      }
      if (gone.length) d.store.remove(gone);
      result.unsaved = gone.length;
      d.changed();
      return result;
    },

    fetch(id: string): Promise<ReelFetchResult> {
      const already = running.get(id);
      if (already) return already;
      const account = d.store.accounts().find((a) => a.id === id);
      const partition = d.store.partitionOf(id);
      if (!account || !partition) return Promise.reject(new Error('That Instagram account is no longer signed in here'));
      const job = run(account, partition).finally(() => running.delete(id));
      running.set(id, job);
      return job;
    },
  };
}

export type InstagramAccounts = ReturnType<typeof createInstagramAccounts>;
