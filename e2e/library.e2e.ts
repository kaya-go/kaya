/**
 * Library panel tests
 *
 * Covers the inline rename flow. The tree renderer is handed to react-arborist
 * as a component type, so an unstable renderer identity remounts rows and
 * destroys the focused rename field (see #146): these tests pin that down by
 * typing in the middle of a name and checking the caret never jumps.
 *
 * Also covers keeping the header filename in step with the open file, which is
 * a separate store from the library item — both rename and move-into-collision
 * (see #210).
 *
 * Also covers how the context menu is dismissed, including after a tree drag
 * (see #181), and what a drag moves, calls off or must not start from.
 */

import JSZip from 'jszip';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

test.setTimeout(20000);

/**
 * Creates a folder in the library and returns its row locator.
 *
 * Works on the page that is open and does not load it: closing the dialog takes its
 * history entry back a moment later (`useCloseOnBack`), and that `history.back()`
 * cancels a navigation started right after this returns. See `historySettled`.
 */
async function createFolder(page: Page, name: string) {
  const newFolderButton = page.locator('.library-btn[title="New Folder"]');
  await expect(newFolderButton).toBeVisible();
  await newFolderButton.click();

  const dialogInput = page.locator('.library-dialog-input');
  await expect(dialogInput).toBeVisible();
  await dialogInput.fill(name);
  await page.locator('.library-dialog-btn.primary').click();

  // The row shows up before the dialog closes.
  const row = page.locator('.library-tree-node', { hasText: name });
  await expect(row).toBeVisible();
  await expect(dialogInput).toHaveCount(0);
  return row;
}

/** Waits until a closed dialog has given its history entry back, so the page can navigate. */
async function historySettled(page: Page) {
  await expect
    .poll(() => page.evaluate(() => Boolean(window.history.state?.kayaOverlay)))
    .toBe(false);
}

/** Loads an SGF and saves it to the library, which makes it the open library file. */
async function openLibraryFile(page: Page, name: string) {
  await page.locator('.app-header input[type="file"][accept^=".sgf"]').setInputFiles({
    name,
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from('(;GM[1]FF[4]SZ[19];B[pd];W[dp])'),
  });
  await expect(page.locator('.header-filename').first()).toContainText(name);

  await page.keyboard.press('ControlOrMeta+s');
  const row = page.locator('.library-tree-node', { hasText: name });
  await expect(row).toBeVisible();
  return row;
}

/** Opens the context menu on a row and starts renaming it. */
async function startRename(page: Page, row: ReturnType<Page['locator']>) {
  await row.click({ button: 'right' });
  await page.locator('.library-context-menu-item', { hasText: 'Rename' }).click();

  const input = page.locator('.library-tree-node-input');
  await expect(input).toBeFocused();
  return input;
}

// The menu opens with its top-left corner on the right-click point (the row's
// centre), so follow-up pointer actions aim at the row's top-left corner to stay
// clear of it.
const ROW_CORNER = { x: 5, y: 5 };

/**
 * Presses a tree row and carries it over a folder, until the folder shows it will
 * take the drop. The button stays down.
 *
 * The tree finds the row under the pointer when React renders the move, so a release
 * sent right after the last move can still land on the row before. The highlight comes
 * from that same row. See specs/2027-01-02-library-tree-arborist-5.md.
 */
async function dragOverFolder(
  page: Page,
  source: ReturnType<Page['locator']>,
  folder: ReturnType<Page['locator']>
) {
  const from = (await source.boundingBox())!;
  const to = (await folder.boundingBox())!;
  await page.mouse.move(from.x + ROW_CORNER.x, from.y + ROW_CORNER.y);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await expect(folder).toHaveClass(/\bdrop-target\b/);
}

/** Drags a tree row into a folder. */
async function dragIntoFolder(
  page: Page,
  source: ReturnType<Page['locator']>,
  folder: ReturnType<Page['locator']>
) {
  await dragOverFolder(page, source, folder);
  await page.mouse.up();
}

test.describe('Library rename', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('keeps the caret in place while typing', async ({ page }) => {
    const row = await createFolder(page, 'Joseki');
    const input = await startRename(page, row);

    // The name starts out selected; collapse the selection to the start and
    // walk the caret to just after "Jos".
    await page.keyboard.press('ArrowLeft');
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('ArrowRight');
    }

    // Each keystroke must land where the caret is, not at the end of the name.
    await page.keyboard.type('XYZ');

    await expect(input).toHaveValue('JosXYZeki');
    expect(await input.evaluate(el => (el as HTMLInputElement).selectionStart)).toBe(6);
  });

  test('commits the new name on Enter', async ({ page }) => {
    const row = await createFolder(page, 'Fuseki');
    const input = await startRename(page, row);

    await input.fill('Renamed Fuseki');
    await page.keyboard.press('Enter');

    await expect(input).toHaveCount(0);
    await expect(page.locator('.library-tree-node', { hasText: 'Renamed Fuseki' })).toBeVisible();
  });

  test('discards the edit on Escape', async ({ page }) => {
    const row = await createFolder(page, 'Tsumego');
    const input = await startRename(page, row);

    await input.fill('Should not stick');
    await page.keyboard.press('Escape');

    await expect(input).toHaveCount(0);
    await expect(page.locator('.library-tree-node', { hasText: 'Tsumego' })).toBeVisible();
    await expect(page.locator('.library-tree-node', { hasText: 'Should not stick' })).toHaveCount(
      0
    );
  });

  test('renaming the open file updates the header filename', async ({ page }) => {
    const row = await openLibraryFile(page, 'opening.sgf');
    const input = await startRename(page, row);

    await input.fill('renamed.sgf');
    await page.keyboard.press('Enter');

    await expect(input).toHaveCount(0);
    await expect(page.locator('.header-filename').first()).toContainText('renamed.sgf');
  });

  test('renaming another item leaves the header filename alone', async ({ page }) => {
    const folder = await createFolder(page, 'Joseki');
    await openLibraryFile(page, 'opening.sgf');
    const input = await startRename(page, folder);

    await input.fill('Renamed Joseki');
    await page.keyboard.press('Enter');

    await expect(page.locator('.library-tree-node', { hasText: 'Renamed Joseki' })).toBeVisible();
    await expect(page.locator('.header-filename').first()).toContainText('opening.sgf');
  });

  // moveItem also runs makeUniqueName; a collision in the destination renames
  // the stored item without going through renameItem (see follow-up to #210).
  test('moving the open file into a name collision updates the header', async ({ page }) => {
    const target = await createFolder(page, 'Dest');
    const first = await openLibraryFile(page, 'opening.sgf');

    // Park a same-named file inside Dest so the next move must uniquify.
    await dragIntoFolder(page, first, target);
    await expect(
      page.locator('[role="treeitem"][aria-level="2"]', { hasText: 'opening.sgf' })
    ).toBeVisible();

    // Load+save another root file with the same name (clears loadedFileId first).
    // Do not reuse openLibraryFile: an opening.sgf row already exists under Dest.
    await page.locator('.app-header input[type="file"][accept^=".sgf"]').setInputFiles({
      name: 'opening.sgf',
      mimeType: 'application/x-go-sgf',
      buffer: Buffer.from('(;GM[1]FF[4]SZ[19];B[qd];W[dd])'),
    });
    await expect(page.locator('.header-filename').first()).toContainText('opening.sgf');
    // Ctrl+S still updates the open library file until clearLoadedFile commits;
    // wait so Save creates a new root item instead of overwriting Dest/opening.sgf.
    await expect(page.locator('.library-tree-node.loaded')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+s');
    const second = page.locator('[role="treeitem"][aria-level="1"]', { hasText: 'opening.sgf' });
    await expect(second).toBeVisible();

    await dragIntoFolder(page, second, target);

    await expect(
      page.locator('[role="treeitem"][aria-level="2"]', { hasText: 'opening (1).sgf' })
    ).toBeVisible();
    await expect(page.locator('.header-filename').first()).toContainText('opening (1).sgf');
  });
});

test('a new folder is still there after a reload', async ({ page }) => {
  await page.goto('/');
  const first = await createFolder(page, 'Alpha');
  const second = await createFolder(page, 'Bravo');
  await historySettled(page);

  await page.reload();

  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
});

test.describe('Library context menu', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('closes on Escape', async ({ page }) => {
    const row = await createFolder(page, 'Openings');
    await row.click({ button: 'right' });
    await expect(page.locator('.library-context-menu')).toBeVisible();

    await page.keyboard.press('Escape');

    await expect(page.locator('.library-context-menu')).toHaveCount(0);
  });

  test('closes on a press outside it', async ({ page }) => {
    const row = await createFolder(page, 'Middlegame');
    await row.click({ button: 'right' });
    await expect(page.locator('.library-context-menu')).toBeVisible();

    await row.click({ position: ROW_CORNER });

    await expect(page.locator('.library-context-menu')).toHaveCount(0);
  });

  test('closes on wheel scroll over the tree', async ({ page }) => {
    const row = await createFolder(page, 'Endgame');
    await row.click({ button: 'right' });
    await expect(page.locator('.library-context-menu')).toBeVisible();

    await row.hover({ position: ROW_CORNER });
    await page.mouse.wheel(0, 100);

    await expect(page.locator('.library-context-menu')).toHaveCount(0);
  });

  test('does not stick after dragging an item into a folder', async ({ page }) => {
    const target = await createFolder(page, 'Alpha');
    const source = await createFolder(page, 'Beta');
    await source.click({ button: 'right' });
    await expect(page.locator('.library-context-menu')).toBeVisible();

    // A drag ends without a click, which is what used to leave the menu open.
    await dragIntoFolder(page, source, target);

    await expect(page.locator('.library-context-menu')).toHaveCount(0);
    await expect(
      page.locator('[role="treeitem"][aria-level="2"]', { hasText: 'Beta' })
    ).toBeVisible();
  });
});

test.describe('Library drag', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  const child = (page: Page, name: string) =>
    page.locator('[role="treeitem"][aria-level="2"]', { hasText: name });

  test('moves every selected item, and selects nothing else', async ({ page }) => {
    const target = await createFolder(page, 'Alpha');
    const b = await createFolder(page, 'Bravo');
    const c = await createFolder(page, 'Charlie');
    const d = await createFolder(page, 'Delta');
    await b.click();
    await d.click({ modifiers: ['ControlOrMeta'] });

    await dragOverFolder(page, d, target);
    await expect(page.locator('.library-drag-preview')).toContainText('2');
    await page.mouse.up();

    await expect(child(page, 'Bravo')).toBeVisible();
    await expect(child(page, 'Delta')).toBeVisible();
    await expect(child(page, 'Charlie')).toHaveCount(0);
    await expect(page.locator('.library-drag-preview')).toHaveCount(0);
    // The release is not a click on the row under it.
    await expect(target).not.toHaveClass(/\bselected\b/);
    await expect(c).not.toHaveClass(/\bselected\b/);
  });

  test('Escape calls off the drag and leaves a cut alone', async ({ page }) => {
    const target = await createFolder(page, 'Alpha');
    const source = await createFolder(page, 'Beta');
    await source.click();
    await page.keyboard.press('ControlOrMeta+x');
    await expect(source).toHaveClass(/\bcut\b/);

    await dragOverFolder(page, source, target);
    await page.keyboard.press('Escape');
    await expect(page.locator('.library-drag-preview')).toHaveCount(0);
    await page.mouse.up();

    await expect(target).not.toHaveClass(/\bdrop-target\b/);
    await expect(source).toHaveClass(/\bcut\b/);
    await expect(child(page, 'Beta')).toHaveCount(0);
    // With no drag under way, Escape puts the cut back.
    await page.keyboard.press('Escape');
    await expect(source).not.toHaveClass(/\bcut\b/);
  });

  test('starts from the main mouse button only', async ({ page }) => {
    const target = await createFolder(page, 'Alpha');
    const source = await createFolder(page, 'Beta');
    const from = (await source.boundingBox())!;
    const to = (await target.boundingBox())!;
    const carry = async (button: 'left' | 'middle') => {
      await page.mouse.move(from.x + ROW_CORNER.x, from.y + ROW_CORNER.y);
      await page.mouse.down({ button });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    };

    await carry('middle');
    await expect(page.locator('.library-drag-preview')).toHaveCount(0);
    await page.mouse.up({ button: 'middle' });

    // The same gesture does drag with the main button.
    await carry('left');
    await expect(page.locator('.library-drag-preview')).toBeVisible();
    await page.mouse.up();
  });
});

test.describe('Library import', () => {
  // 1x1 transparent PNG.
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  );
  const game = (name: string) => ({
    name,
    mimeType: 'application/x-go-sgf',
    buffer: Buffer.from('(;GM[1]FF[4]SZ[19];B[pd];W[dp])'),
  });

  test('a photo among the files opens recognition and the games after it are still stored', async ({
    page,
  }) => {
    await page.goto('/');
    await page
      .locator('.library-panel input[type="file"]')
      .setInputFiles([
        game('first.sgf'),
        { name: 'board.png', mimeType: 'image/png', buffer: PNG },
        game('second.sgf'),
        game('third.sgf'),
      ]);

    for (const name of ['first.sgf', 'second.sgf', 'third.sgf']) {
      await expect(page.locator('.library-tree-node', { hasText: name })).toBeVisible();
    }
    await expect(page.locator('.brd-dialog')).toBeVisible();
  });

  // The tree drags with the mouse, files from the system come as HTML5 drag events.
  test('a file dropped on a row is stored in the library', async ({ page }) => {
    await page.goto('/');
    const row = await createFolder(page, 'Joseki');
    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['(;GM[1]FF[4]SZ[19];B[pd])'], 'dropped.sgf'));
      return transfer;
    });

    await row.dispatchEvent('dragenter', { dataTransfer });
    await row.dispatchEvent('dragover', { dataTransfer });
    await expect(page.locator('.library-drop-zone')).toBeVisible();
    await row.dispatchEvent('drop', { dataTransfer });

    await expect(page.locator('.library-drop-zone')).toHaveCount(0);
    await expect(page.locator('.library-tree-node', { hasText: 'dropped.sgf' })).toBeVisible();
  });

  test('a ZIP imported while the library is still opening lists every game', async ({ page }) => {
    // Hold the database open back for a second, so the import starts first. Its
    // refresh used to be dropped, the tree keeping what the startup read had seen
    // in the middle of the import.
    await page.addInitScript(() => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (this: IDBFactory, ...args: [string, number?]) {
        const request = open.apply(this, args);
        let onsuccess: ((event: Event) => void) | null = null;
        Object.defineProperty(request, 'onsuccess', {
          get: () => onsuccess,
          set: handler => (onsuccess = handler),
        });
        request.addEventListener('success', event =>
          setTimeout(() => onsuccess?.call(request, event), 1000)
        );
        return request;
      };
    });
    const zip = new JSZip();
    for (let i = 1; i <= 30; i++) {
      zip.file(`game-${String(i).padStart(2, '0')}.sgf`, '(;GM[1]FF[4]SZ[19];B[pd];W[dp])');
    }

    await page.goto('/');
    await page.locator('.library-panel input[type="file"]').setInputFiles({
      name: 'games.zip',
      mimeType: 'application/zip',
      buffer: await zip.generateAsync({ type: 'nodebuffer' }),
    });

    await expect(page.locator('.library-stats')).toContainText('30 games');
    await expect(page.locator('.library-tree-node', { hasText: 'game-01.sgf' })).toBeVisible();
  });
});

test.describe('Unsaved changes after the open file is gone', () => {
  test('Clear library forgets the open file, so the dialog does not offer a Save', async ({
    page,
  }) => {
    await page.goto('/');
    await openLibraryFile(page, 'kept.sgf');

    await page.locator(`.library-btn[title="Clear Library"]`).click();
    await page.locator('.library-dialog-btn.danger, .library-dialog-btn.primary').last().click();
    await expect(page.locator('.library-tree-node')).toHaveCount(0);

    // Edit the game, then open another one: the edits have nowhere to be saved.
    await page.locator('.shudan-vertex[data-x="10"][data-y="10"]').click();
    await page.locator('.app-header input[type="file"][accept^=".sgf"]').setInputFiles({
      name: 'other.sgf',
      mimeType: 'application/x-go-sgf',
      buffer: Buffer.from('(;GM[1]FF[4]SZ[19];B[dd])'),
    });
    await expect(page.locator('.unsaved-changes-btn.discard')).toBeVisible();
    await expect(page.locator('.unsaved-changes-btn.save')).toHaveCount(0);
  });
});

test.describe('Library selection and clipboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  const selected = (row: ReturnType<Page['locator']>) => expect(row).toHaveClass(/\bselected\b/);
  const notSelected = (row: ReturnType<Page['locator']>) =>
    expect(row).not.toHaveClass(/\bselected\b/);

  test('Cmd/Ctrl-click and Shift-click build a group', async ({ page }) => {
    const a = await createFolder(page, 'Alpha');
    const b = await createFolder(page, 'Bravo');
    const c = await createFolder(page, 'Charlie');

    await a.click();
    await c.click({ modifiers: ['ControlOrMeta'] });
    await selected(a);
    await notSelected(b);
    await selected(c);

    // A modifier click on a selected row takes it out of the group.
    await c.click({ modifiers: ['ControlOrMeta'] });
    await selected(a);
    await notSelected(c);

    // Shift ranges from the last plain click.
    await a.click();
    await c.click({ modifiers: ['Shift'] });
    await selected(a);
    await selected(b);
    await selected(c);
  });

  test('a folder copied into itself holds one copy', async ({ page }) => {
    const folder = await createFolder(page, 'Joseki');
    await createFolder(page, 'Fuseki');

    await folder.click({ button: 'right' });
    await page.locator('.library-context-menu-item', { hasText: 'Copy' }).click();
    await folder.click({ button: 'right' });
    await page.locator('.library-context-menu-item', { hasText: /^Paste$/ }).click();

    await folder.dblclick();
    const rows = page.locator('.library-tree-node', { hasText: 'Joseki' });
    await expect(rows).toHaveCount(2);
    // The copy is the folder as it was: empty, not a copy of itself.
    await rows.nth(1).dblclick();
    await expect(rows).toHaveCount(2);
  });
});
