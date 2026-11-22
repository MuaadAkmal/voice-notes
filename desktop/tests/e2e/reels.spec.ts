import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, type TestApp } from './launch';
import { mediaIdOf } from '../../src/shared/reels/instagram';
import { nextSignIn } from './reels-instagram';

let t: TestApp;

test.afterEach(async () => {
  await t.close();
});

/** Six made-up saved reels, newest first. */
const SIX = [
  { code: 'GYM01', caption: 'Leg day finisher #fitness', username: 'coach_a' },
  { code: 'GYM02', caption: 'Mobility for desk workers #fitness #mobility', username: 'coach_b' },
  { code: 'FTB01', caption: 'Messi free kick breakdown #football', username: 'ball_x' },
  { code: 'PIA01', caption: 'Piano cover of an old song', username: 'keys' },
  { code: 'EDT01', caption: 'Three cuts every editor should know', username: 'cutter' },
  { code: 'SUN01', caption: 'Sun is alone every day, yet still shines', username: 'quotes' },
];

/** Opens the Reels tab and signs in to the Instagram stand-in as @me, whose six saved reels come straight in. */
async function signInWithSix(): Promise<void> {
  await nextSignIn(t, 'me', SIX);
  await t.dashboard.getByRole('button', { name: /^Reels/ }).click();
  await t.dashboard.getByRole('button', { name: 'Sign in to Instagram' }).first().click();
  await expect(t.dashboard.getByTestId('reel-tile')).toHaveCount(6);
}

test('the Reels tab signs in to Instagram, gets the saved reels, adds a category and plays a reel', async () => {
  t = await launch();
  const d = t.dashboard;
  await nextSignIn(t, 'me', SIX);

  await d.getByRole('button', { name: /^Reels/ }).click();
  await expect(d.getByText('Bring in your saved reels')).toBeVisible();
  await expect(d.getByRole('button', { name: 'Import export' })).toHaveCount(0);
  await d.getByRole('button', { name: 'Sign in to Instagram' }).first().click();
  await expect(d.getByText('@me: Imported 6 new reels · 6 in Other')).toBeVisible();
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

  // Open a reel: one with no video file (licensed music) plays on Instagram's own page, in the account's session.
  await d.getByRole('button', { name: /^@coach_a/ }).click();
  const player = d.getByTestId('reel-player');
  await expect(player).toContainText('Leg day finisher');
  await expect(player).toContainText('#fitness');
  await expect(player).toContainText('1 / 6');
  const view = player.getByTestId('instagram-view');
  await expect(view).toHaveAttribute('src', 'https://www.instagram.com/reel/GYM01/');
  await expect(view).toHaveAttribute('partition', /^persist:ig-/);
  // Main's guard let it attach (it refuses anything but a reel page in an Instagram session).
  await expect
    .poll(() => t.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length))
    .toBe(1);
  await expect(player.getByRole('button', { name: 'Sign in to Instagram (optional)' })).toHaveCount(0);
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
  await t.app.evaluate(() => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    h.reels.videos.FTB01 = { kind: 'ok', url: 'https://video.test.fbcdn.net/ftb01.mp4' };
  });
  await signInWithSix();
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
  // Playback speed: 1× → 1.5× → 2× → 1×, remembered.
  await player.getByRole('button', { name: 'Playback speed 1×' }).click();
  await expect(player.getByRole('button', { name: 'Playback speed 1.5×' })).toBeVisible();
  expect(await d.evaluate(() => localStorage.getItem('reels.speed'))).toBe('1.5');
  await player.getByRole('button', { name: 'Playback speed 1.5×' }).click();
  await player.getByRole('button', { name: 'Playback speed 2×' }).click();
  await expect(player.getByRole('button', { name: 'Playback speed 1×' })).toBeVisible();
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
  await signInWithSix();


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
  await t.app.evaluate((_e, alice02Info) => {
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
    ig.collections.alice = [{ id: '17', name: 'Gym' }];
    ig.other.alice = {
      '/api/v1/feed/collection/17/posts/': page(['ALICE01', 'ALICE02'], false),
      // ALICE02 has licensed music: Instagram gives its video file only to a signed-in session.
      [alice02Info]: { status: 200, json: { items: [{ video_versions: [{ width: 720, height: 1280, url: 'https://video.test.fbcdn.net/alice02.mp4' }] }] } },
    };
  }, `/api/v1/media/${mediaIdOf('ALICE02')}/info/`);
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

  // One whose video file the account's session gets plays in the app's own player, not Instagram's page.
  await d.getByRole('button', { name: /^@by_alice02/ }).click();
  await expect(player.locator('video[src="https://video.test.fbcdn.net/alice02.mp4"]')).toHaveCount(1);
  await expect(player.getByTestId('instagram-view')).toHaveCount(0);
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
  await d.keyboard.press('Escape');

  // Unsave on Instagram from the player, no confirmation: Instagram's button is pressed in bob's session, the reel leaves the app.
  const unsaved = () => t.app.evaluate(() => (globalThis as unknown as { __voiceNotes: { reels: { instagram: { unsaved: string[] } } } }).__voiceNotes.reels.instagram.unsaved);
  await d.getByRole('button', { name: /^@by_bob0001/ }).click();
  await player.getByRole('button', { name: 'Unsave on Instagram' }).click();
  await expect(d.getByText('Unsaved 1 reel on Instagram')).toBeVisible();
  await expect.poll(unsaved).toEqual(['bob BOB0001']);
  await d.keyboard.press('Escape');
  await expect(d.getByTestId('reel-tile')).toHaveCount(3);

  // And from a tile's menu; a reel no signed-in account saved (alice's) doesn't offer it.
  await d.getByRole('button', { name: /^@by_alice01/ }).click({ button: 'right' });
  await expect(d.getByRole('menuitem', { name: 'Unsave on Instagram' })).toHaveCount(0);
  await d.keyboard.press('Escape');
  await d.getByRole('button', { name: /^@by_shared1/ }).click({ button: 'right' });
  await d.getByRole('menuitem', { name: 'Unsave on Instagram' }).click();
  // The unsave from the player may still have its toast up: the newest one.
  await expect(d.getByText('Unsaved 1 reel on Instagram').last()).toBeVisible();
  await expect.poll(unsaved).toEqual(['bob BOB0001', 'bob SHARED1']);
  await expect(d.getByTestId('reel-tile')).toHaveCount(2);
});

test('a reel is transcribed only when asked, its words are searchable, and Make a page puts it in a Reels page', async () => {
  // One local server: the reel's "video" (a WAV the dashboard decodes) and a Whisper server that hears a sentence.
  const tone = fs.readFileSync(path.join(__dirname, 'fixtures', 'tone.wav'));
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') return void res.writeHead(200, { 'content-type': 'video/mp4' }).end(tone);
    req.resume();
    req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: ' boil the pasta for nine minutes' })));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    t = await launch();
    const d = t.dashboard;
    await t.app.evaluate((_e, url) => {
      const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
      h.reels.videos.GYM01 = { kind: 'ok', url };
    }, `${base}/gym01.mp4`);
    await d.evaluate(
      (u) => window.dashboardApi.setSettings({ transcription: { provider: 'server', baseUrl: u, model: 'whisper', localModel: null } }),
      `${base}/v1`,
    );
    await signInWithSix();
    // Nothing is transcribed on its own.
    await d.getByRole('textbox', { name: 'Search reels' }).fill('pasta');
    await expect(d.getByText('No reels match.')).toBeVisible();
    await d.getByRole('textbox', { name: 'Search reels' }).fill('');

    await d.getByRole('button', { name: /^@coach_a/ }).click({ button: 'right' });
    await d.getByRole('menuitem', { name: 'Transcribe' }).click();
    await expect(d.getByText('Transcribed', { exact: true })).toBeVisible();
    await d.getByRole('textbox', { name: 'Search reels' }).fill('nine minutes');
    await expect(d.getByTestId('reel-tile')).toHaveCount(1);

    // The player shows the transcript, and offers no second Transcribe.
    await d.getByRole('button', { name: /^@coach_a/ }).click();
    const player = d.getByTestId('reel-player');
    await expect(player.getByTestId('reel-transcript')).toContainText('boil the pasta for nine minutes');
    await expect(player.getByRole('button', { name: 'Transcribe' })).toHaveCount(0);
    await d.screenshot({ path: '.superpowers/shots/reels-transcript.png' });

    // Make a page: in a Reels folder, titled from the caption, with the transcript; Open goes to it.
    await player.getByRole('button', { name: 'Make a page' }).click();
    await expect(d.getByText('Made a page in Reels')).toBeVisible();
    // The player covers the toast, so it offers Open page itself.
    await player.getByRole('button', { name: 'Open page' }).click();
    await expect(player).toHaveCount(0);
    await expect(d.getByLabel('Title')).toHaveValue('Leg day finisher');
    await expect(d.locator('.cm-content')).toContainText('boil the pasta for nine minutes');

    // A reel Instagram won't hand over still gets its page, and the toast says why it has no transcript.
    await d.getByRole('button', { name: /^Reels/ }).first().click();
    await d.getByRole('textbox', { name: 'Search reels' }).fill('');
    await d.getByRole('button', { name: /^@keys/ }).click({ button: 'right' });
    await d.getByRole('menuitem', { name: 'Make a page' }).click();
    await expect(d.getByText(/^Made a page without a transcript: Instagram doesn't share this reel's video here/)).toBeVisible();
    // Both in the one Reels folder.
    await expect
      .poll(async () => {
        const [pages, folders] = await d.evaluate(() => Promise.all([window.dashboardApi.listPages(), window.dashboardApi.listFolders()]));
        const reels = folders.filter((f) => f.name === 'Reels');
        return [reels.length, pages.filter((p) => p.folderId === reels[0]?.id).map((p) => p.title).sort()];
      })
      .toEqual([1, ['Leg day finisher', 'Piano cover of an old song']]);
  } finally {
    server.close();
  }
});

test('a reel on screen a few seconds counts as watched; Not watched hides it; the menu can undo it', async () => {
  t = await launch();
  const d = t.dashboard;
  await signInWithSix();
  const tiles = d.getByTestId('reel-tile');
  await expect(d.locator('[data-testid="reel-tile"][data-watched="false"]')).toHaveCount(6);

  await d.getByRole('button', { name: /^@coach_a/ }).click();
  await expect(d.getByTestId('reel-player')).toContainText('Leg day finisher');
  // The grid is behind the player's modal (hidden from role queries): the tile by its attributes.
  await expect(d.locator('[data-testid="reel-tile"][aria-label^="@coach_a"]')).toHaveAttribute('data-watched', 'true', { timeout: 8000 });
  await d.keyboard.press('Escape');

  await d.getByRole('button', { name: 'Not watched' }).click();
  await expect(tiles).toHaveCount(5);
  await d.getByRole('button', { name: 'Not watched' }).click();
  await expect(tiles).toHaveCount(6);

  await d.getByRole('button', { name: /^@coach_a/ }).click({ button: 'right' });
  await d.getByRole('menuitem', { name: 'Mark as not watched' }).click();
  await expect(d.locator('[data-testid="reel-tile"][data-watched="false"]')).toHaveCount(6);
});

test('the Monday digest fetches new saves and says what came in; the Home card opens Reels on Not watched', async () => {
  t = await launch();
  const d = t.dashboard;
  await signInWithSix();
  // Next Monday, 10:00 (this machine's time): the six reels were saved within the week before it.
  const monday = new Date();
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
  monday.setHours(10, 0, 0, 0);
  const shown = await t.app.evaluate(async (_e, now) => {
    const digest = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes.reels.digest; // eslint-disable-line @typescript-eslint/no-explicit-any
    // The first check only notes this week; nothing is shown until Monday.
    await digest.check();
    digest.setNow(() => now);
    await digest.check();
    await digest.check(); // once a week
    return digest.shown as string[];
  }, monday.getTime());
  expect(shown).toEqual(['6 reels saved last week · 6 not watched yet']);

  await d.getByRole('button', { name: /^Home/ }).click();
  await d.getByRole('button', { name: 'Add widget' }).click();
  const dialog = d.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Reels this week', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add widget' }).click();
  const card = d.getByTestId('reels-widget');
  await expect(card).toContainText('Saved this week');
  await expect(card).toContainText('6 not watched in all');
  await card.getByRole('button', { name: 'Watch the new ones' }).click();
  await expect(d.getByRole('button', { name: 'Not watched' })).toHaveAttribute('aria-pressed', 'true');
  await expect(d.getByTestId('reel-tile')).toHaveCount(6);
});
