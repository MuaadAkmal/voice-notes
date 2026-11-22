import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, EyeOff, LogIn, Plus, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { Reel, ReelAccountView, ReelCategory, Settings } from '../../../shared/channels';
import { cleanIpcError } from '../../../shared/format';
import { rangeSelect, toggle } from '../../../shared/reels/selection';
import { byAccount, fetchResultText, filterReels, transcribeResultText, unsaveResultText, withCounts } from '../../../shared/reels/view';
import { onDropped } from '../dnd';
import { Avatar } from '../Avatar';
import { useConfirm } from '../ConfirmDialog';
import { useToast } from '../Toast';
import { firstName, useAccount } from '../useAccount';
import { AccountPicker } from './AccountPicker';
import { AutoSortSwitch, PlanExplainer } from './AutoSortSwitch';
import { CategoryDialog, type CategoryDraft } from './CategoryDialog';
import { CategoryTabs } from './CategoryTabs';
import { ReelGrid } from './ReelGrid';
import { ReelFeed } from './ReelFeed';
import { SelectionBar } from './SelectionBar';
import { useReels } from './useReels';

const api = window.dashboardApi;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ACCOUNT_KEY = 'reels.account';
const UNWATCHED_KEY = 'reels.unwatched';
const readAccount = () => {
  try {
    return localStorage.getItem(ACCOUNT_KEY) ?? 'all';
  } catch {
    return 'all';
  }
};

/** 'move-new': a new category the selection moves into once it exists. */
type Editing = { mode: 'new' } | { mode: 'move-new' } | { mode: 'edit'; category: ReelCategory } | null;

/** Saved Instagram reels from the user's signed-in accounts, in their own categories, laid out like a profile. */
export function ReelsPage({ onOpenPage, showUnwatched = 0 }: { onOpenPage: (id: string) => void; /** A new number: turn Not watched on. */ showUnwatched?: number }) {
  const toast = useToast();
  const confirm = useConfirm();
  const account = useAccount();
  const { reels, categories, autoSortAllowed, accounts } = useReels();
  // Whose saved reels the tab shows: 'all' or an Instagram account id.
  const [igAccount, setIgAccount] = useState(readAccount);
  const pickAccount = (id: string) => {
    setIgAccount(id);
    try {
      localStorage.setItem(ACCOUNT_KEY, id);
    } catch {
      // Only remembered for next time.
    }
  };
  // Running fetches: account id → reels read so far.
  const [fetching, setFetching] = useState<Record<string, number>>({});
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  // Not watched: only reels never opened in the player (remembered for next time).
  const [unwatchedOnly, setUnwatchedOnly] = useState(() => {
    try {
      return localStorage.getItem(UNWATCHED_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!showUnwatched) return;
    setUnwatchedOnly(true);
    setTab('all');
    try {
      localStorage.setItem(UNWATCHED_KEY, '1');
    } catch {
      // Only remembered for next time.
    }
  }, [showUnwatched]);
  const toggleUnwatched = () =>
    setUnwatchedOnly((on) => {
      try {
        localStorage.setItem(UNWATCHED_KEY, on ? '0' : '1');
      } catch {
        // Only remembered for next time.
      }
      return !on;
    });
  const [playing, setPlaying] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [explainPlan, setExplainPlan] = useState(false);
  // Selection mode: tiles toggle instead of playing; Shift-click ranges from the last one clicked.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  // Reels just removed or being unsaved: off the screen before main's answer.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  // Pages made from reels this visit: the player offers Open page for them (its own dialog would cover a toast).
  const [madePages, setMadePages] = useState<Record<string, string>>({});
  // Reels being transcribed (or made into a page) right now.
  const [working, setWorking] = useState<Set<string>>(new Set());
  const work = (ids: string[], on: boolean) =>
    setWorking((w) => {
      const next = new Set(w);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const endSelection = () => {
    setSelecting(false);
    setSelected(new Set());
    setAnchor(null);
  };

  useEffect(() => {
    const load = () => api.getSettings().then(setSettings);
    load();
    return api.onSettingsChanged(load);
  }, []);
  // Esc leaves selection mode (unless a dialog is taking it); a drop onto a tab ends it too.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[role="dialog"]') && endSelection();
    window.addEventListener('keydown', onKey);
    const off = onDropped(endSelection);
    return () => {
      window.removeEventListener('keydown', onKey);
      off();
    };
  }, [selecting]);
  // A deleted category's tab can't stay open. Only a category that was listed and is gone counts: a new one's
  // tab opens before the reloaded list has it.
  const listed = useRef(new Set<string>());
  useEffect(() => {
    const ids = new Set(categories.map((c) => c.id));
    if (tab !== 'all' && listed.current.has(tab) && !ids.has(tab)) setTab('all');
    listed.current = ids;
  }, [categories, tab]);

  // A signed-out-and-removed account's picker choice falls back to All.
  const picked = igAccount !== 'all' && accounts.some((a) => a.id === igAccount) ? igAccount : 'all';
  const mine = useMemo(() => byAccount(reels ?? [], picked).filter((r) => !hidden.has(r.id)), [reels, picked, hidden]);
  const tabs = useMemo(() => (picked === 'all' ? categories : withCounts(categories, mine)), [categories, mine, picked]);
  const shown = useMemo(() => filterReels(mine, tab, query, unwatchedOnly), [mine, tab, query, unwatchedOnly]);
  useEffect(() => api.onReelsFetchProgress(({ accountId, found }) => setFetching((f) => (accountId in f ? { ...f, [accountId]: found } : f))), []);
  // The feed keeps the tab's order from when it opened: moving the reel you're watching doesn't drop it.
  const [feedIds, setFeedIds] = useState<string[]>([]);
  const feed = useMemo(() => {
    const byId = new Map((reels ?? []).map((r) => [r.id, r]));
    return feedIds.flatMap((id) => (hidden.has(id) ? [] : (byId.get(id) ?? [])));
  }, [reels, feedIds, hidden]);
  const play = (r: Reel) => {
    setFeedIds(shown.map((x) => x.id));
    setPlaying(r.id);
  };
  const fail = (e: unknown) => toast(cleanIpcError(e));

  const addAccount = async () => {
    try {
      const added = await api.reelsAddAccount();
      if (added) {
        toast(`Signed in as @${added.username}`);
        pickAccount(added.id);
        // Straight on to its saved reels and collections.
        await fetchAccounts([added.id]);
      }
    } catch (e) {
      fail(e);
    }
  };
  const signOut = async (a: ReelAccountView) => {
    const ok = await confirm({
      title: `Sign out of @${a.username}?`,
      description: 'Its reels stay here, under All accounts.',
      confirmLabel: 'Sign out',
    });
    if (ok) await api.reelsSignOut(a.id).catch(fail);
  };
  // One account after another (All: each signed-in one), never two at once.
  async function fetchAccounts(ids: string[]) {
    for (const id of ids) {
      setFetching((f) => ({ ...f, [id]: 0 }));
      try {
        toast(fetchResultText(await api.reelsFetch(id)));
      } catch (e) {
        fail(e);
      } finally {
        setFetching((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== id)));
      }
    }
  }
  const fetchSaved = () => fetchAccounts(accounts.filter((a) => a.signedIn && (picked === 'all' || a.id === picked)).map((a) => a.id));
  const move = (ids: string[], categoryId: string) => {
    if (ids.some((id) => selected.has(id))) endSelection();
    return api.reelsMove(ids, categoryId).catch(fail);
  };
  const selectClick = (r: Reel, e: React.MouseEvent) => {
    setSelecting(true);
    setSelected((sel) => (e.shiftKey ? rangeSelect(shown.map((x) => x.id), anchor, r.id, sel) : toggle(sel, r.id)));
    setAnchor(r.id);
  };
  // Off the screen at once, no confirmation; the watched one moves on to the next reel that stays.
  const leave = (ids: string[]) => {
    if (ids.some((id) => selected.has(id))) endSelection();
    if (playing !== null && ids.includes(playing)) {
      const at = feed.findIndex((r) => r.id === playing);
      const next = feed.slice(at + 1).find((r) => !ids.includes(r.id)) ?? feed.slice(0, at).reverse().find((r) => !ids.includes(r.id));
      setPlaying(next?.id ?? null);
    }
    setHidden((h) => new Set([...h, ...ids]));
  };
  const unhide = (ids: string[]) => setHidden((h) => new Set([...h].filter((id) => !ids.includes(id))));
  const remove = async (ids: string[]) => {
    leave(ids);
    await api.reelsRemove(ids).catch((e) => {
      unhide(ids);
      fail(e);
    });
  };
  // Unsave on Instagram: gone from the screen at once while main presses Instagram's button for each (a pause
  // between); any still saved afterwards come back.
  const unsave = async (ids: string[]) => {
    leave(ids);
    try {
      toast(unsaveResultText(await api.reelsUnsave(ids)));
    } catch (e) {
      fail(e);
    } finally {
      unhide(ids);
    }
  };
  // On demand only: the reels asked for that aren't transcribed yet (photos have nothing to hear).
  const transcribe = async (ids: string[]) => {
    const byId = new Map((reels ?? []).map((r) => [r.id, r]));
    const todo = ids.filter((id) => {
      const r = byId.get(id);
      return r && r.transcript === null && r.media !== 'image' && !working.has(id);
    });
    if (ids.some((id) => selected.has(id))) endSelection();
    if (todo.length === 0) return toast(ids.length === 1 ? 'Already transcribed' : 'Nothing left to transcribe');
    work(todo, true);
    if (todo.length > 1) toast(`Transcribing ${plural(todo.length, 'reel')}…`);
    try {
      toast(transcribeResultText(await api.reelsTranscribe(todo)));
    } catch (e) {
      fail(e);
    } finally {
      work(todo, false);
    }
  };
  const makePage = async (r: Reel) => {
    if (working.has(r.id)) return;
    work([r.id], true);
    try {
      const { pageId, error } = await api.reelsMakePage(r.id);
      setMadePages((m) => ({ ...m, [r.id]: pageId }));
      toast(error ? `Made a page without a transcript: ${error}` : 'Made a page in Reels', {
        label: 'Open',
        onClick: () => {
          setPlaying(null);
          onOpenPage(pageId);
        },
      });
    } catch (e) {
      fail(e);
    } finally {
      work([r.id], false);
    }
  };
  const setWatched = (ids: string[], watched: boolean) => {
    if (ids.some((id) => selected.has(id))) endSelection();
    return api.reelsSetWatched(ids, watched).catch(fail);
  };
  const openExternal = (r: Reel) => api.openExternal(r.url).catch(fail);
  const saveCategory = async (draft: CategoryDraft) => {
    try {
      if (editing?.mode === 'edit') await api.reelsUpdateCategory(editing.category.id, draft);
      else {
        const created = await api.reelsAddCategory(draft.name, draft.keywords);
        if (editing?.mode === 'move-new') await move([...selected], created.id);
        setTab(created.id);
      }
    } catch (e) {
      fail(e);
      throw e;
    }
  };
  const deleteCategory = async (c: ReelCategory) => {
    const ok = await confirm({
      title: `Delete ${c.name}?`,
      description: c.count ? `Its ${plural(c.count, 'reel')} move to Other.` : undefined,
      confirmLabel: 'Delete',
    });
    if (ok) await api.reelsDeleteCategory(c.id).catch(fail);
  };
  const sortOther = async () => {
    if (!autoSortAllowed) return setExplainPlan(true);
    try {
      const moved = await api.reelsSortOther();
      toast(moved ? `Moved ${plural(moved, 'reel')}` : 'Nothing matched');
    } catch (e) {
      fail(e);
    }
  };

  if (!reels || !settings) return null;
  const name = account?.state === 'signed-in' ? account.name : '';
  const userCategories = categories.filter((c) => !c.builtin).length;
  const pickedView = accounts.find((a) => a.id === picked);
  // Reels read so far by the fetch this button started (All: the account it's on).
  const running = Object.entries(fetching).filter(([id]) => picked === 'all' || id === picked);
  const fetchingNow = running.length ? running[0][1] : null;

  return (
    <div className="mx-auto max-w-4xl px-8 py-8">
      <header className="flex flex-wrap items-center gap-5">
        <Avatar name={name || 'You'} src={account?.state === 'signed-in' ? account.avatar : null} className="h-20 w-20 text-2xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{name ? `${firstName(name)}'s reels` : 'Your reels'}</h1>
          <p className="mt-1 text-sm text-muted-foreground" data-testid="reels-counts">
            {plural(mine.length, 'saved reel')} · {userCategories} {userCategories === 1 ? 'category' : 'categories'}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {accounts.length > 0 ? (
              <AccountPicker accounts={accounts} account={picked} onPick={pickAccount} onAdd={addAccount} onSignOut={signOut} />
            ) : (
              <Button size="sm" variant="outline" onClick={addAccount}>
                <LogIn className="h-4 w-4" />
                Sign in to Instagram
              </Button>
            )}
            {pickedView && !pickedView.signedIn ? (
              <Button size="sm" onClick={addAccount}>
                <LogIn className="h-4 w-4" />
                Sign in again
              </Button>
            ) : (
              accounts.some((a) => a.signedIn) && (
                <Button size="sm" onClick={fetchSaved} disabled={fetchingNow !== null}>
                  <RefreshCw className={fetchingNow !== null ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
                  {fetchingNow !== null ? `Getting saved reels… ${fetchingNow}` : 'Get saved reels'}
                </Button>
              )
            )}
            <Button size="sm" variant="outline" onClick={() => setEditing({ mode: 'new' })}>
              <Plus className="h-4 w-4" />
              Category
            </Button>
            {reels.length > 0 && !selecting && (
              <Button size="sm" variant="outline" onClick={() => setSelecting(true)}>
                <CheckSquare className="h-4 w-4" />
                Select
              </Button>
            )}
            <AutoSortSwitch
              allowed={autoSortAllowed}
              on={settings.reelsAutoSort}
              onChange={(v) => api.setSettings({ reelsAutoSort: v }).then(setSettings).catch(fail)}
            />
            <label className="flex items-center gap-2 text-sm text-muted-foreground" title="Each Monday: new saves are fetched, then a notification says what came in">
              <Switch checked={settings.reelsDigest} onCheckedChange={(v) => api.setSettings({ reelsDigest: v }).then(setSettings).catch(fail)} aria-label="Monday digest" />
              Monday digest
            </label>
          </div>
        </div>
      </header>

      {reels.length === 0 ? (
        <EmptyState onSignIn={accounts.some((a) => a.signedIn) ? null : addAccount} onFetch={fetchSaved} fetching={fetchingNow} />
      ) : (
        <>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <CategoryTabs
                categories={tabs}
                total={mine.length}
                tab={tab}
                onTab={setTab}
                onEdit={(c) => setEditing({ mode: 'edit', category: c })}
                onDelete={deleteCategory}
                onReorder={(ids) => api.reelsReorder(ids).catch(fail)}
                onDropReels={move}
                onSortOther={sortOther}
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border bg-background px-3 text-sm focus-within:ring-2 focus-within:ring-ring">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                aria-label="Search reels"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search captions, hashtags, creators and transcripts"
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
            </label>
            <Button size="sm" variant={unwatchedOnly ? 'default' : 'outline'} className="h-9" aria-pressed={unwatchedOnly} onClick={toggleUnwatched}>
              <EyeOff className="h-4 w-4" />
              Not watched
            </Button>
          </div>
          <div className="mt-3">
            {shown.length ? (
              <ReelGrid
                reels={shown}
                categories={categories}
                selected={selected}
                selecting={selecting}
                onOpen={play}
                onSelectClick={selectClick}
                onMove={move}
                onOpenExternal={openExternal}
                onRemove={remove}
                onUnsave={unsave}
                onTranscribe={transcribe}
                onMakePage={makePage}
                onSetWatched={setWatched}
              />
            ) : (
              <p className="py-16 text-center text-sm text-muted-foreground">
                {query ? 'No reels match.' : unwatchedOnly ? 'You’ve watched everything here.' : 'No reels here yet.'}
              </p>
            )}
          </div>
          {selecting && (
            <SelectionBar
              count={selected.size}
              categories={categories}
              onMove={(categoryId) => move([...selected], categoryId)}
              onNewCategory={() => setEditing({ mode: 'move-new' })}
              onRemove={() => remove([...selected])}
              onUnsave={() => unsave([...selected])}
              onTranscribe={() => transcribe([...selected])}
              onSelectAll={() => setSelected((sel) => new Set([...sel, ...shown.map((r) => r.id)]))}
              onCancel={endSelection}
            />
          )}
        </>
      )}

      <ReelFeed
        reels={feed}
        activeId={playing !== null && feed.some((r) => r.id === playing) ? playing : null}
        onActive={setPlaying}
        categories={categories}
        onMove={(id, categoryId) => move([id], categoryId)}
        onOpenExternal={openExternal}
        onUnsave={(r) => unsave([r.id])}
        onTranscribe={(r) => transcribe([r.id])}
        onMakePage={makePage}
        madePages={madePages}
        onOpenPage={(pageId) => {
          setPlaying(null);
          onOpenPage(pageId);
        }}
        onWatched={(r) => void api.reelsSetWatched([r.id], true).catch(() => undefined)}
        working={working}
        onClose={() => setPlaying(null)}
        accounts={accounts}
        onSignIn={addAccount}
      />
      <CategoryDialog
        open={editing !== null}
        title={editing?.mode === 'edit' ? `Edit ${editing.category.name}` : editing?.mode === 'move-new' ? `Move ${plural(selected.size, 'reel')} to a new category` : 'New category'}
        initial={editing?.mode === 'edit' ? editing.category : undefined}
        submitLabel={editing?.mode === 'edit' ? 'Save' : editing?.mode === 'move-new' ? 'Add and move' : 'Add category'}
        onSubmit={saveCategory}
        onClose={() => setEditing(null)}
      />
      <PlanExplainer open={explainPlan} onClose={() => setExplainPlan(false)} />
    </div>
  );
}

function EmptyState({ onSignIn, onFetch, fetching }: { onSignIn: (() => void) | null; onFetch: () => void; fetching: number | null }) {
  return (
    <div className="mt-10 rounded-2xl border bg-card p-6">
      <h2 className="text-base font-medium">Bring in your saved reels</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Sign in to Instagram here: your saved reels come straight in, and each collection becomes a category.
      </p>
      {onSignIn ? (
        <Button className="mt-4" onClick={onSignIn}>
          <LogIn className="h-4 w-4" />
          Sign in to Instagram
        </Button>
      ) : (
        <Button className="mt-4" onClick={onFetch} disabled={fetching !== null}>
          <RefreshCw className={fetching !== null ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
          {fetching !== null ? `Getting saved reels… ${fetching}` : 'Get saved reels'}
        </Button>
      )}
    </div>
  );
}