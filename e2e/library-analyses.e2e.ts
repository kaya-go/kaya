/**
 * A library file keeps one analysis per model, across saving, opening another
 * game and switching models
 *
 * The models are not networks: the library keys an analysis by the storage id
 * of the selected model, and the engine failing to load it is not what is
 * tested. The analysis comes from the files, as it does from an earlier session.
 */

import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

test.setTimeout(20000);
test.use({ locale: 'en-US' });

/** Storage id of the upload `selectModel` stores for `name`. */
function uploadedModelId(name: string): string {
  return createHash('sha256').update(`bytes of ${name}`).digest('base64url');
}

/** An analysed game: the root and two moves. `mid` names the model, if any. */
function analysedGame(mid?: string): string {
  const ka = JSON.stringify({ w: 0.7, s: 2, v: 50, m: [], e: 2, mid }).replace(/\]/g, '\\]');
  return `(;GM[1]FF[4]SZ[19]KA[${ka}];B[pd]KA[${ka}];W[dp]KA[${ka}])`;
}

// The chart line through three positions. Flat, so never "visible".
const THREE_POINTS = /^M [^L]+L [^L]+L [^L]+$/;

const row = (page: Page, name: string) =>
  page.locator('.library-tree-node', { has: page.getByText(name, { exact: true }) });
const winRateLine = (page: Page) => page.locator('.winrate-line');

async function importSgf(page: Page, name: string, content: string) {
  await page.locator('.library-panel input[type="file"]').setInputFiles({
    name,
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from(content),
  });
  await expect(row(page, name)).toBeVisible();
}

async function open(page: Page, name: string) {
  await row(page, name).dblclick();
  await expect(page.locator('.header-filename').first()).toContainText(name);
}

/** Adds the model, or selects it again when its bytes are already stored. */
async function selectModel(page: Page, name: string) {
  // Not a pointer click: the toast saying the previous model failed to load
  // covers the button for ten seconds.
  await page.locator('.kaya-config-trigger').dispatchEvent('click');
  await page.locator('.model-upload-section input[type="file"]').setInputFiles({
    name: `${name}.onnx`,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(`bytes of ${name}`),
  });
  await expect(page.locator('.user-models .model-variant-item', { hasText: name })).toContainText(
    'Active'
  );
  await page.keyboard.press('Escape');
  await expect(page.locator('.kaya-config-modal')).toHaveCount(0);
}

/** Positions stored per model, and how many analyses the text still carries. */
function stored(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ inText: number; byModel: Record<string, number> }>((resolve, reject) => {
        const request = indexedDB.open('kaya-library');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['contents', 'analyses']);
          const contents = tx.objectStore('contents').getAll();
          const analyses = tx.objectStore('analyses').getAll();
          tx.onerror = () => reject(tx.error);
          tx.oncomplete = () => {
            db.close();
            resolve({
              inText:
                contents.result
                  .map(({ sgf }) => sgf)
                  .join('')
                  .split('KA[').length - 1,
              byModel: Object.fromEntries(
                analyses.result.map(({ modelId, results }) => [
                  modelId,
                  Object.keys(results).length,
                ])
              ),
            });
          };
        };
      })
  );
}

test('a save stores the analysis under its model, and each model finds its own', async ({
  page,
}) => {
  await page.goto('/');
  await selectModel(page, 'net-a');
  await importSgf(page, 'analysed.sgf', analysedGame());
  await importSgf(page, 'other.sgf', '(;GM[1]FF[4]SZ[19];B[dd])');

  await open(page, 'analysed.sgf');
  await expect(winRateLine(page)).toHaveAttribute('d', THREE_POINTS);
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => stored(page))
    .toEqual({ inText: 0, byModel: { [uploadedModelId('net-a')]: 3 } });

  await open(page, 'other.sgf');
  await expect(winRateLine(page)).not.toHaveAttribute('d', THREE_POINTS);
  await open(page, 'analysed.sgf');
  await expect(winRateLine(page)).toHaveAttribute('d', THREE_POINTS);

  // Nothing is known to the second model, and saving that leaves the first alone.
  await selectModel(page, 'net-b');
  await expect(winRateLine(page)).not.toHaveAttribute('d', THREE_POINTS);
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => stored(page))
    .toEqual({
      inText: 0,
      byModel: { [uploadedModelId('net-a')]: 3, [uploadedModelId('net-b')]: 0 },
    });

  await selectModel(page, 'net-a');
  await expect(winRateLine(page)).toHaveAttribute('d', THREE_POINTS);
});

test('a game opened before its model is there keeps the analysis when saved', async ({ page }) => {
  await page.goto('/');
  await importSgf(page, 'analysed.sgf', analysedGame('net-a.onnx'));
  await expect.poll(() => stored(page)).toEqual({ inText: 0, byModel: { 'net-a.onnx': 3 } });
  await open(page, 'analysed.sgf');

  await selectModel(page, 'net-a');
  await expect(winRateLine(page)).toHaveAttribute('d', THREE_POINTS);

  // The save replaces the model's row with what the editor holds.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('.toast', { hasText: 'Saved to library' })).toBeVisible();
  expect(await stored(page)).toEqual({
    inText: 0,
    byModel: { [uploadedModelId('net-a')]: 3 },
  });
});
