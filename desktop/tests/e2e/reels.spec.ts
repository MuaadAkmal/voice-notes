import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { expect, test } from '@playwright/test';
import { item } from '../unit/reels/fixtures';
import { launch, type TestApp } from './launch';

let t: TestApp;

test.afterEach(async () => {
  await t.close();
});

/** A made-up export zip of six reels. */
function exportZip(): string {
  const posts = [
    item({ code: 'GYM01', caption: 'Leg day finisher', tags: ['fitness'], username: 'coach_a', ts: 1795000006 }),
    item({ code: 'GYM02', caption: 'Mobility for desk workers', tags: ['fitness', 'mobility'], username: 'coach_b', ts: 1795000005 }),
    item({ code: 'FTB01', caption: 'Messi free kick breakdown', tags: ['football'], username: 'ball_x', ts: 1795000004 }),
    item({ code: 'PIA01', caption: 'Piano cover of an old song', username: 'keys', ts: 1795000003 }),
    item({ code: 'EDT01', caption: 'Three cuts every editor should know', username: 'cutter', ts: 1795000002 }),
    item({ code: 'SUN01', caption: 'Sun is alone every day, yet still shines', username: 'quotes', ts: 1795000001 }),
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-reels-e2e-'));
  const file = path.join(dir, 'instagram-export.zip');
  fs.writeFileSync(file, zipSync({ 'your_instagram_activity/saved/saved_posts.json': strToU8(JSON.stringify(posts)) }));
  return file;
}

test('the Reels tab imports an export, adds a category and plays a reel', async () => {
  t = await launch();
  const d = t.dashboard;
  const zip = exportZip();
  await t.app.evaluate((_e, p) => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    h.reels.importFile(p);
  }, zip);

  await d.getByRole('button', { name: /^Reels/ }).click();
  await expect(d.getByText('Bring in your saved reels')).toBeVisible();
  await d.getByRole('button', { name: 'Import export' }).first().click();
  await expect(d.getByText('Imported 6 new reels · 6 in Other')).toBeVisible();
  await expect(d.getByTestId('reel-tile')).toHaveCount(6);
  await expect(d.getByTestId('reels-counts')).toHaveText('6 saved reels · 0 categories');

  // Free plan: auto-sort is locked behind a plan badge.
  await d.getByRole('button', { name: 'Standard / Pro' }).click();
  await expect(d.getByText("It's on the Standard and Pro plans.")).toBeVisible();
  await d.keyboard.press('Escape');

  // A new category opens as its own tab, empty.
  await d.getByRole('button', { name: 'Category' }).click();
  await d.getByRole('textbox', { name: 'Category name' }).fill('Gym');
  await d.getByRole('textbox', { name: 'Keywords' }).fill('fitness, workout');
  await d.getByRole('button', { name: 'Add category' }).click();
  await expect(d.getByRole('tab', { name: /^Gym/ })).toHaveAttribute('aria-selected', 'true');
  await expect(d.getByText('No reels here yet.')).toBeVisible();

  // Search across All finds by caption.
  await d.getByRole('tab', { name: /^All/ }).click();
  await d.getByRole('textbox', { name: 'Search reels' }).fill('messi');
  await expect(d.getByTestId('reel-tile')).toHaveCount(1);
  await d.getByRole('textbox', { name: 'Search reels' }).fill('');

  // Open a reel: one with no video file (licensed music) plays on Instagram's own page, logged out.
  await d.getByRole('button', { name: /^@coach_a/ }).click();
  const player = d.getByTestId('reel-player');
  await expect(player).toContainText('Leg day finisher');
  await expect(player).toContainText('#fitness');
  await expect(player).toContainText('1 / 6');
  const view = player.getByTestId('instagram-view');
  await expect(view).toHaveAttribute('src', 'https://www.instagram.com/reel/GYM01/');
  await expect(view).toHaveAttribute('partition', 'reels-web');
  // Main's guard let it attach (it refuses anything but a reel page in an Instagram session).
  await expect
    .poll(() => t.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length))
    .toBe(1);
  await expect(player.getByRole('button', { name: 'Sign in to Instagram (optional)' })).toBeVisible();
  await player.getByRole('button', { name: 'Open on Instagram' }).last().click();
  await expect
    .poll(() => t.app.evaluate(() => (globalThis as unknown as { __voiceNotes: { openedExternal: string[] } }).__voiceNotes.openedExternal))
    .toContain('https://www.instagram.com/reel/GYM01/');
  await player.getByRole('button', { name: 'Next reel' }).click();
  await expect(player).toContainText('Mobility for desk workers');
  await d.screenshot({ path: '.superpowers/shots/reels-player.png' });
  await d.keyboard.press('Escape');
  await expect(player).toHaveCount(0);
  await d.screenshot({ path: '.superpowers/shots/reels.png' });
});

test('the feed plays a reel’s video file, steps by keys and wheel, and keeps a moved reel in view', async () => {
  t = await launch();
  const d = t.dashboard;
  const zip = exportZip();
  await t.app.evaluate((_e, p) => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    h.reels.importFile(p);
    h.reels.videos.FTB01 = { kind: 'ok', url: 'https://video.test.fbcdn.net/ftb01.mp4' };
  }, zip);
  await d.getByRole('button', { name: /^Reels/ }).click();
  await d.getByRole('button', { name: 'Import export' }).first().click();
  await expect(d.getByTestId('reel-tile')).toHaveCount(6);
  await d.evaluate(() => (window as unknown as { dashboardApi: { reelsAddCategory(n: string, k: string[]): Promise<unknown> } }).dashboardApi.reelsAddCategory('Gym', []));
  // From the Other tab, which the reel will leave.
  await d.getByRole('tab', { name: /^Other/ }).click();

  await d.getByRole('button', { name: /^@coach_a/ }).click();
  const player = d.getByTestId('reel-player');
  await expect(player).toContainText('1 / 6');
  await d.keyboard.press('ArrowDown');
  await expect(player).toContainText('2 / 6');
  await player.hover();
  await d.mouse.wheel(0, 120);
  await expect(player).toContainText('3 / 6');
  await expect(player).toContainText('Messi free kick breakdown');
  // A reel with a video file plays it in the app's own player.
  await expect(player.locator('video[src="https://video.test.fbcdn.net/ftb01.mp4"]')).toHaveCount(1);
  await d.keyboard.press('ArrowUp');
  await expect(player).toContainText('2 / 6');

  // Moving the reel being watched to another category keeps it (and the feed) where it is.
  await player.getByRole('combobox', { name: 'Category' }).click();
  await d.getByRole('option', { name: 'Gym' }).click();
  await expect(player.getByRole('combobox', { name: 'Category' })).toHaveText('Gym');
  await expect(player).toContainText('Mobility for desk workers');
  await expect(player).toContainText('2 / 6');
  await player.getByRole('button', { name: 'Close' }).click();
  await expect(player).toHaveCount(0);
  await expect(d.getByRole('tab', { name: /^Gym/ })).toContainText('1');
  await expect(d.getByTestId('reel-tile')).toHaveCount(5);
});

test('selecting many reels moves them together; Esc ends selecting', async () => {
  t = await launch();
  const d = t.dashboard;
  const zip = exportZip();
  await t.app.evaluate((_e, p) => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    h.reels.importFile(p);
  }, zip);
  await d.getByRole('button', { name: /^Reels/ }).click();
  await d.getByRole('button', { name: 'Import export' }).first().click();
  await expect(d.getByTestId('reel-tile')).toHaveCount(6);

  // Into a new category straight from the bar.
  await d.getByRole('button', { name: 'Select', exact: true }).click();
  const tiles = d.getByTestId('reel-tile');
  await tiles.nth(0).click();
  await tiles.nth(2).click({ modifiers: ['Shift'] });
  const bar = d.getByTestId('reel-selection-bar');
  await expect(bar).toContainText('3 selected');
  await d.screenshot({ path: '.superpowers/shots/reels-selecting.png' });
  await bar.getByRole('button', { name: 'Move to…' }).click();
  await d.getByRole('menuitem', { name: 'New category…' }).click();
  await d.getByRole('textbox', { name: 'Category name' }).fill('Sport');
  await d.getByRole('button', { name: 'Add and move' }).click();
  await expect(d.getByRole('tab', { name: /^Sport/ })).toContainText('3');
  await expect(d.getByRole('tab', { name: /^Other/ })).toContainText('3');
  await expect(bar).toHaveCount(0);

  // Ctrl-click starts selecting too; Esc clears it without moving anything.
  await d.getByRole('tab', { name: /^All/ }).click();
  await tiles.nth(4).click({ modifiers: ['Control'] });
  await expect(bar).toContainText('1 selected');
  await d.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect(d.getByRole('tab', { name: /^Other/ })).toContainText('3');
});

test('signed-in Instagram accounts fetch their saved reels; the picker shows each one’s; signing out keeps them', async () => {
  t = await launch();
  const d = t.dashboard;
  await t.app.evaluate(() => {
    const ig = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes.reels.instagram; // eslint-disable-line @typescript-eslint/no-explicit-any
    const page = (codes: string[], more: boolean) => ({
      status: 200,
      json: {
        items: codes.map((c) => ({ media: { code: c, product_type: 'clips', caption: { text: `${c} #fitness` }, user: { username: `by_${c.toLowerCase()}` } } })),
        more_available: more,
        next_max_id: more ? 'next' : undefined,
      },
    });
    ig.signIns.push({ igUserId: '111', username: 'alice' }, { igUserId: '222', username: 'bob' });
    ig.pages.alice = [page(['ALICE01', 'SHARED1'], true), page(['ALICE02'], false)];
    ig.pages.bob = [page(['SHARED1', 'BOB0001'], false)];
    // Alice's Gym collection on Instagram.
    ig.other.alice = {
      '/api/v1/collections/list/?collection_types=%5B%22MEDIA%22%5D': { status: 200, json: { items: [{ collection_id: 17, collection_name: 'Gym' }], more_available: false } },
      '/api/v1/feed/collection/17/posts/': page(['ALICE01', 'ALICE02'], false),
    };
  });
  await d.getByRole('button', { name: /^Reels/ }).click();
  await d.getByRole('button', { name: 'Sign in to Instagram' }).first().click();
  await expect(d.getByText('Signed in as @alice')).toBeVisible();
  const picker = d.getByRole('button', { name: 'Instagram account' });
  await expect(picker).toHaveText('@alice');

  // Signing in fetches its saved reels and makes its collections categories, no export needed.
  await expect(d.getByText('@alice: Imported 3 new reels · 3 in Other · 1 category from your collections · 2 moved into them')).toBeVisible();
  await expect(d.getByTestId('reel-tile')).toHaveCount(3);
  await expect(d.getByRole('tab', { name: /^Gym/ })).toContainText('2');

  await picker.click();
  await d.getByRole('menuitem', { name: 'Add Instagram account' }).click();
  await expect(picker).toHaveText('@bob');
  await expect(d.getByText('@bob: Imported 1 new reel · 1 in Other · 1 already here')).toBeVisible();
  await expect(d.getByTestId('reel-tile')).toHaveCount(2);
  await expect(d.getByTestId('reels-counts')).toHaveText('2 saved reels · 1 category');

  await picker.click();
  await d.getByRole('menuitem', { name: 'All accounts' }).click();
  await expect(d.getByTestId('reel-tile')).toHaveCount(4);

  // A licensed reel plays in the session of the account that saved it, with no sign-in button.
  await d.getByRole('button', { name: /^@by_bob0001/ }).click();
  const player = d.getByTestId('reel-player');
  await expect(player.getByTestId('instagram-view')).toHaveAttribute('partition', /^persist:ig-/);
  await expect(player.getByRole('button', { name: 'Sign in to Instagram (optional)' })).toHaveCount(0);
  await d.keyboard.press('Escape');

  await picker.click();
  await d.getByRole('menuitem', { name: '@alice' }).click();
  await expect(d.getByTestId('reel-tile')).toHaveCount(3);
  await picker.click();
  await d.getByRole('menuitem', { name: 'Sign out of @alice' }).click();
  await d.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(picker).toHaveText('All accounts');
  await expect(d.getByTestId('reel-tile')).toHaveCount(4);
  await picker.click();
  await expect(d.getByRole('menuitem', { name: '@alice' })).toHaveCount(0);
  await expect(d.getByRole('menuitem', { name: '@bob' })).toHaveCount(1);
});
