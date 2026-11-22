import type { ReelPageResult } from '../../shared/channels';
import { REELS_FOLDER, reelPageBody, reelPageTitle } from '../../shared/reels/page';
import type { FolderStore } from '../store/folder-store';
import type { PageStore } from '../store/page-store';
import type { ReelStore } from '../store/reel-store';
import type { ReelTranscriber } from './transcriber';

type Deps = {
  reels: Pick<ReelStore, 'get'>;
  transcriber: Pick<ReelTranscriber, 'one'>;
  folders: Pick<FolderStore, 'list' | 'create'>;
  pages: Pick<PageStore, 'create' | 'rename' | 'setBody'>;
  /** Pages and folders changed (the sidebar reloads both). */
  changed: () => void;
};

/**
 * A page for a reel in the Reels folder (a top-level folder of that name, ignoring case, else a new one), transcribed
 * first when it isn't yet and can be. A failed transcription still makes the page, and says why it has no transcript.
 */
export async function makeReelPage(d: Deps, id: string): Promise<ReelPageResult> {
  let reel = d.reels.get(id);
  if (!reel) throw new Error('That reel is no longer here');
  let error: string | null = null;
  if (reel.transcript === null && reel.media !== 'image') {
    try {
      await d.transcriber.one(id);
      reel = d.reels.get(id) ?? reel;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const folder =
    d.folders.list().find((f) => f.parentId === null && f.name.toLowerCase() === REELS_FOLDER.toLowerCase()) ??
    d.folders.create(REELS_FOLDER, null);
  const page = d.pages.create(folder.id);
  d.pages.rename(page.id, reelPageTitle(reel));
  d.pages.setBody(page.id, reelPageBody(reel));
  d.changed();
  return { pageId: page.id, error };
}
