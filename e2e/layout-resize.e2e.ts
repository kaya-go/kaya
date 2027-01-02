/**
 * The desktop layout's resizable panels: dragged sizes survive a reload and a
 * collapsed section, and a drag leaves the keyboard to the game
 */

import { test, expect, type Locator, type Page } from '@playwright/test';

test.setTimeout(20000);
test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

const SECTIONS = ['game-tree-panel', 'game-info-panel', 'comment-panel'];

const box = async (page: Page, id: string) => (await page.locator(`#${id}`).boundingBox())!;
const width = async (page: Page, id: string) => Math.round((await box(page, id)).width);
const heights = (page: Page) =>
  Promise.all(SECTIONS.map(async id => Math.round((await box(page, id)).height)));

/** Each sidebar section's share of the three, in percent. */
async function shares(page: Page) {
  const sizes = await heights(page);
  const total = sizes.reduce((a, b) => a + b, 0);
  return sizes.map(size => Math.round((100 * size) / total));
}

const columnHandle = (page: Page) => page.locator('#main-layout > .resize-handle').last();
const sectionHandle = (page: Page) => page.locator('#sidebar-group > .resize-handle').first();

async function drag(page: Page, handle: Locator, dx: number, dy: number) {
  const { x, y, width, height } = (await handle.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 5 });
  await page.mouse.up();
}

const toggle = (page: Page, section: string) =>
  page.locator('.collapse-toggle', { hasText: section }).click();

test('the default columns and sections are percentages of the window', async ({ page }) => {
  await page.goto('/');

  // 25 / 75 / 25 scaled to 100, then 50 / 35 / 15
  await expect.poll(() => width(page, 'left-panel')).toBeGreaterThan(280);
  expect(await width(page, 'left-panel')).toBeLessThan(295);
  expect(await width(page, 'sidebar-panel')).toBeLessThan(295);
  expect(await shares(page)).toEqual([50, 35, 15]);
});

test('dragged sizes survive a reload', async ({ page }) => {
  await page.goto('/');
  const sidebar = await width(page, 'sidebar-panel');
  const [tree] = await heights(page);

  await drag(page, columnHandle(page), -100, 0);
  await drag(page, sectionHandle(page), 0, -80);

  expect(Math.abs((await width(page, 'sidebar-panel')) - sidebar - 100)).toBeLessThan(4);
  expect(Math.abs(tree - (await heights(page))[0] - 80)).toBeLessThan(4);
  const dragged = [await width(page, 'sidebar-panel'), ...(await heights(page))];

  // A double click on a handle does not reset its panel
  await columnHandle(page).dblclick();
  await sectionHandle(page).dblclick();
  expect([await width(page, 'sidebar-panel'), ...(await heights(page))]).toEqual(dragged);

  await page.reload();
  await expect
    .poll(async () => [await width(page, 'sidebar-panel'), ...(await heights(page))])
    .toEqual(dragged);
});

test('a reopened section finds the sizes it had', async ({ page }) => {
  await page.goto('/');
  await drag(page, sectionHandle(page), 0, -120);
  const dragged = await heights(page);

  await toggle(page, 'Game Info');
  await expect(page.locator('#game-info-panel')).toHaveCount(0);
  await drag(page, sectionHandle(page), 0, 90);
  const withoutInfo = (await box(page, 'game-tree-panel')).height;

  await toggle(page, 'Game Info');
  await expect.poll(() => heights(page)).toEqual(dragged);

  await toggle(page, 'Game Info');
  await expect.poll(async () => (await box(page, 'game-tree-panel')).height).toBe(withoutInfo);
});

test('sizes saved before the upgrade are restored', async ({ page }) => {
  // The format react-resizable-panels 3 wrote for `autoSaveId="kaya-sidebar-group"`
  await page.addInitScript(() => {
    localStorage.setItem(
      'react-resizable-panels:kaya-sidebar-group',
      JSON.stringify({
        'comment-panel,game-info-panel,game-tree-panel': {
          expandToSizes: {},
          layout: [20, 30, 50],
        },
      })
    );
  });
  await page.goto('/');

  await expect.poll(() => shares(page)).toEqual([20, 30, 50]);
});

test('after a handle is used, arrow keys navigate the game and leave it alone', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.app-header input[type="file"][accept^=".sgf"]').setInputFiles({
    name: 'three-moves.sgf',
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from('(;GM[1]FF[4]SZ[9];B[aa];W[bb];B[cc])'),
  });
  await expect(page.locator('.app-header')).toContainText('three-moves.sgf');
  const stones = page.locator('.shudan-vertex.shudan-sign_1, .shudan-vertex.shudan-sign_-1');
  await page.keyboard.press('End');
  await expect(stones).toHaveCount(3);

  await drag(page, columnHandle(page), -40, 0);
  const sidebar = await width(page, 'sidebar-panel');
  await page.keyboard.press('ArrowLeft');
  await expect(stones).toHaveCount(2);
  expect(await width(page, 'sidebar-panel')).toBe(sidebar);

  // A click that does not move the handle must not give it the keyboard either
  await columnHandle(page).click();
  await page.keyboard.press('ArrowLeft');
  await expect(stones).toHaveCount(1);
  expect(await width(page, 'sidebar-panel')).toBe(sidebar);
});
