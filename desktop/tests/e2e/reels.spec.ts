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

  // Open a reel: one with no video file (licensed music) says so and offers Instagram.
  await d.getByRole('button', { name: /^@coach_a/ }).click();
  const player = d.getByTestId('reel-player');
  await expect(player).toContainText('Leg day finisher');
  await expect(player).toContainText('#fitness');
  await expect(player).toContainText('only plays on Instagram');
  await expect(player).toContainText('1 / 6');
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
