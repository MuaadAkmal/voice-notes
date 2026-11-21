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

test('1,500 reels: a thumbnail landing does not stall the page', async () => {
  const posts = Array.from({ length: 1500 }, (_, i) =>
    item({ code: `R${String(i).padStart(5, '0')}`, caption: `Reel number ${i} #tag${i % 20}`, tags: [`tag${i % 20}`], username: `creator${i % 90}`, ts: 1795000000 + i }),
  );
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-reels-perf-')), 'export.zip');
  fs.writeFileSync(file, zipSync({ 'saved/saved_posts.json': strToU8(JSON.stringify(posts)) }));

  t = await launch();
  const d = t.dashboard;
  await t.app.evaluate((_e, p) => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    h.reels.importFile(p);
  }, file);
  await d.getByRole('button', { name: /^Reels/ }).click();
  await d.getByRole('button', { name: 'Import export' }).first().click();
  await expect(d.getByTestId('reel-tile')).toHaveCount(1500, { timeout: 30_000 });

  const ids = await d.evaluate(async () =>
    (await (window as unknown as { dashboardApi: { reelsList(): Promise<{ id: string }[]> } }).dashboardApi.reelsList()).slice(0, 10).map((r) => r.id),
  );
  await d.evaluate(() => {
    const w = window as unknown as { __longTasks: number[] };
    w.__longTasks = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => w.__longTasks.push(e.duration))).observe({ type: 'longtask' });
  });
  for (const id of ids) {
    await t.app.evaluate(({ BrowserWindow }, reelId) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('reels:thumb', { id: reelId, thumb: 'gone', media: 'unknown' });
    }, id);
    await d.waitForTimeout(150);
  }
  await expect(d.locator('[data-thumb="gone"]')).toHaveCount(10);
  const longTasks = await d.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks);
  const blocked = longTasks.reduce((a, b) => a + b, 0);
  console.log(`10 thumbnail updates over 1,500 tiles: ${longTasks.length} long tasks, ${Math.round(blocked)} ms blocked`);
  expect(blocked).toBeLessThan(200);
});
