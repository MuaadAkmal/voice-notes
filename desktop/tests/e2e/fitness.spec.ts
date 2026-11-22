import { expect, test } from '@playwright/test';
import { startCommandsServer } from './fixtures/commands-server';
import { launch, TEST_USER, type TestApp } from './launch';

let t: TestApp;
let plan = 'standard';
let commands: Awaited<ReturnType<typeof startCommandsServer>>;

test.beforeAll(async () => {
  commands = await startCommandsServer({ userId: TEST_USER }, { plan: () => plan });
});
test.afterAll(async () => {
  await commands.close();
});
test.afterEach(async () => {
  await t?.close();
});

async function open(lastPlan: string) {
  plan = lastPlan;
  t = await launch();
  await t.app.evaluate((_e, url) => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    h.commands.useServer(url);
    h.commands.useToken(async () => 'test-token');
  }, commands.url);
  await t.dashboard.evaluate((p) => window.dashboardApi.setSettings({ lastPlan: p, fitnessTab: true }), lastPlan);
  await t.dashboard.getByRole('button', { name: /^Fitness/ }).click();
  return t.dashboard;
}

/** The first visit's profile: 70 kg, 175 cm, born 1996, moderate, keep weight → ≈2556 kcal this year (2026). */
async function fillProfile(d: TestApp['dashboard']) {
  const dialog = d.getByRole('dialog', { name: 'Profile & targets' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Birth year').fill('1996');
  await dialog.getByLabel('Height (cm)').fill('175');
  await dialog.getByLabel('Weight (kg)').fill('70');
  await dialog.getByLabel('Activity').selectOption('2');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
}

test('the profile sets the targets; a typed meal becomes measured items that rescale; water adds up', async () => {
  const d = await open('standard');
  await fillProfile(d);
  const year = new Date().getFullYear();
  const kcal = Math.round(1.55 * (700 + 1093.75 - 5 * (year - 1996) + 5));
  await expect(d.getByTestId('meter-calories')).toContainText(`/ ${kcal}`);
  await expect(d.getByTestId('meter-protein')).toContainText('/ 112');

  await d.getByLabel('What did you eat').fill('2 rotis, dal');
  await d.keyboard.press('Enter');
  await expect(d.getByTestId('food-item')).toHaveCount(2);
  await expect(d.getByTestId('meal')).toContainText('≈ 200 kcal');
  await expect(d.getByTestId('meter-calories')).toContainText('≈ 200');
  expect(commands.bodies('nutrition')).toEqual([{ text: '2 rotis, dal' }]);

  // A new measurement rescales the item's numbers.
  const amount = d.getByLabel('2 rotis amount');
  await amount.fill('150');
  await amount.press('Enter');
  await expect(d.getByTestId('meter-calories')).toContainText('≈ 250');

  await d.getByRole('button', { name: 'Glass', exact: true }).click();
  await d.getByRole('button', { name: 'Glass', exact: true }).click();
  await expect(d.getByTestId('water-total')).toHaveText('0.5 L / 2.5 L');
  await d.getByRole('button', { name: 'Undo last glass' }).click();
  await expect(d.getByTestId('water-total')).toHaveText('0.25 L / 2.5 L');
  await d.screenshot({ path: '.superpowers/shots/fitness.png' });

  // The whole day in one go: one meal per labelled line, each estimated.
  await d.getByRole('button', { name: 'Whole day' }).click();
  await d.getByLabel("The whole day's meals").fill('Breakfast: 2 eggs, oats\nLunch: biryani\nDinner: 2 rotis');
  await d.getByRole('button', { name: 'Add the day' }).click();
  await expect(d.getByTestId('meal')).toHaveCount(4);
  await expect(d.getByTestId('meter-calories')).toContainText('≈ 650'); // 250 + 4 items × 100
  await d.screenshot({ path: '.superpowers/shots/fitness-day.png' });

  // Past the protein target is a win: green, while calories under target stay as they are.
  await d.getByRole('button', { name: 'Add by hand' }).click();
  await d.getByLabel('Food').fill('whey');
  await d.getByLabel('Calories').fill('120');
  await d.getByLabel('Protein').fill('60');
  await d.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(d.getByTestId('meter-protein')).toContainText('≈ 125');
  await expect(d.getByTestId('meter-protein').locator('[data-tone]')).toHaveAttribute('data-tone', 'success');
  await expect(d.getByTestId('meter-calories').locator('[data-tone]')).toHaveAttribute('data-tone', 'primary');

  // The Fitness today card on Home: today's numbers, and + Glass.
  await d.getByRole('button', { name: /^Home/ }).click();
  await d.getByRole('button', { name: 'Add widget' }).click();
  const dialog = d.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Fitness today', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add widget' }).click();
  const card = d.getByTestId('fitness-widget');
  await expect(card).toContainText('≈ 125 / 112');
  await card.getByRole('button', { name: 'Glass' }).click();
  await expect(card).toContainText('0.5 / 2.5');
  await d.screenshot({ path: '.superpowers/shots/fitness-widget.png' });
});

test('Free: typing a meal explains the plan instead of sending it; adding by hand works', async () => {
  const d = await open('free');
  await fillProfile(d);
  const sent = commands.bodies('nutrition').length;
  await d.getByLabel('What did you eat').fill('2 rotis');
  await d.keyboard.press('Enter');
  await expect(d.getByRole('dialog', { name: 'Meal estimates' })).toBeVisible();
  await d.keyboard.press('Escape');
  expect(commands.bodies('nutrition')).toHaveLength(sent); // nothing sent

  await d.getByLabel('Food').fill('apple');
  await d.getByLabel('Grams').fill('180');
  await d.getByLabel('Calories').fill('95');
  await d.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(d.getByTestId('meal')).toContainText('apple');
  await expect(d.getByTestId('meter-calories')).toContainText('≈ 95');
});

test('the water reminder comes an interval after the last glass, inside the waking hours', async () => {
  const d = await open('standard');
  await fillProfile(d);
  const result = await t.app.evaluate(async () => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    const at = (hour: number, min = 0) => {
      const x = new Date();
      x.setHours(hour, min, 0, 0);
      return x.getTime();
    };
    h.store.fitness.addWater(250, at(9)); // a glass this morning
    const check = (ts: number) => {
      h.fitness.water.setNow(() => ts);
      return h.fitness.water.check();
    };
    return { early: check(at(9, 30)), due: check(at(10, 0)), again: check(at(10, 30)), night: check(at(22)), shown: [...h.fitness.water.shown] };
  });
  expect(result).toEqual({ early: false, due: true, again: false, night: false, shown: ['Time for water · 0.3 / 2.5 L'] });
});

test('Fitness is off until switched on in Connectors; switching it off leaves the tab', async () => {
  t = await launch();
  const d = t.dashboard;
  const tab = d.getByRole('button', { name: /^Fitness/ });
  await expect(d.getByRole('button', { name: /^Reels/ })).toBeVisible();
  await expect(tab).toHaveCount(0);
  // Water reminders don't run while it's off.
  expect(await t.app.evaluate(() => {
    const h = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes; // eslint-disable-line @typescript-eslint/no-explicit-any
    const x = new Date();
    x.setHours(12, 0, 0, 0);
    h.fitness.water.setNow(() => x.getTime());
    return h.fitness.water.check();
  })).toBe(false);

  await d.getByRole('button', { name: /^Connectors/ }).click();
  await d.getByRole('switch', { name: 'Fitness tab' }).click();
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(d.getByRole('dialog', { name: 'Profile & targets' })).toBeVisible();
  await d.keyboard.press('Escape');
  await expect(d.getByRole('heading', { name: 'Fitness' })).toBeVisible();

  await t.dashboard.evaluate(() => window.dashboardApi.setSettings({ fitnessTab: false }));
  await expect(tab).toHaveCount(0);
  await expect(d.getByRole('heading', { name: 'Fitness' })).toHaveCount(0);
});
