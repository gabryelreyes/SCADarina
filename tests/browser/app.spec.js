import { test, expect } from '@playwright/test';
import { getCode, gotoApp, menu, openCode, openCodeEditor, typeAtEnd, waitForStatus } from './helpers.js';

test('the page loads and the default model previews', async ({ page }) => {
  await gotoApp(page);
  await expect(page.locator('#status')).toContainText('PREVIEW ONLY');
  await expect(page.locator('.cm-editor')).toBeAttached();

  // The panel shows the model's parameters, and a value set there is written into the code.
  const teeth = page.locator('.param-item').filter({ has: page.locator('.param-name', { hasText: /^teeth$/ }) });
  await teeth.locator('input[type=number]').fill('42');
  expect(await getCode(page)).toContain('teeth = 42;');
  await expect(page.locator('#file-title')).toHaveClass(/modified/);

  // Typed by hand, a number box is empty for a moment: the code must stay valid meanwhile.
  const chamfer = page.locator('.param-item').filter({ has: page.locator('.param-name', { hasText: /^chamfer_val$/ }) });
  await chamfer.locator('input[type=number]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  expect(await getCode(page)).toContain('chamfer_val = 0.4;');
  await page.keyboard.type('0.8');
  await page.keyboard.press('Tab');
  expect(await getCode(page)).toContain('chamfer_val = 0.8;');
});

test('the page works when the browser blocks storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('storage is blocked', 'SecurityError');
      }
    });
  });
  await gotoApp(page);
  await expect(page.locator('.menu-title')).toHaveCount(5);
  await expect(page.locator('#controls-container .param-item').first()).toBeVisible();
  await menu(page, 'view', 'view-engine-log'); // would store its state
  await expect(page.locator('#engine-log')).toHaveClass(/open/);
});

test('typing marks the file modified and Ctrl+S saves it', async ({ page }) => {
  await gotoApp(page);
  await openCodeEditor(page);
  await typeAtEnd(page, '\n// browser edit');
  await expect(page.locator('#file-title')).toHaveClass(/modified/);

  page.once('dialog', (dialog) => dialog.accept('browser-save'));
  await page.keyboard.press('Control+s');
  await waitForStatus(page, /Saved browser-save\.scad/);
  await expect(page.locator('#file-title')).not.toHaveClass(/modified/);
  await expect(page.locator('#file-title')).toHaveText('browser-save.scad');

  // A name that looks like markup is shown as the text it is.
  page.once('dialog', (dialog) => dialog.accept('<i>markup<i>'));
  await page.keyboard.press('Control+Shift+s');
  await waitForStatus(page, /Saved <i>markup<i>\.scad/, 15_000);
  await expect(page.locator('#status i')).toHaveCount(0);
});

test('an error gets a marker that clears when its line is edited', async ({ page }) => {
  await gotoApp(page);
  await openCodeEditor(page);
  await openCode(page, 'broken.scad', 'cube(10);\ntranslate([1,2,3]) {\n  sphere(r=5\n}\n'); // OpenSCAD reports line 4
  await waitForStatus(page, /^Error/);
  const markers = page.locator('.cm-lint-marker-error');
  await expect(markers).toHaveCount(1);

  await typeAtEnd(page, ' '); // lands on the empty line 5: the marked line 4 is untouched
  await expect(markers).toHaveCount(1);

  await page.keyboard.press('ArrowUp'); // now on the marked line
  await page.keyboard.type(' ');
  await expect(markers).toHaveCount(0);

  // A problem inside a library file is marked on the line that pulls the library in.
  page.once('dialog', (dialog) => dialog.accept()); // discard the edits above
  await openCode(page, 'uses-library.scad', 'cube(1);\nuse <brokenlib/broken.scad>\nbroken_part();\n');
  await waitForStatus(page, /PREVIEW ONLY/);
  await expect(page.locator('.cm-lint-marker-warning')).toHaveCount(1);
  await page.locator('.cm-lint-marker-warning').hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('brokenlib/broken.scad line 3');
});

test('a draft is offered after a reload and can be restored', async ({ page }) => {
  const otherTab = await page.context().newPage();
  await gotoApp(otherTab);
  await gotoApp(page);
  await openCodeEditor(page);
  await typeAtEnd(page, '\n// keep me');
  await page.waitForTimeout(1500); // the draft is written 1 s after the last change

  // Another tab without typed edits leaves this tab's draft alone.
  await otherTab.locator('#controls-container input[type=checkbox]').first().click();
  expect(await page.evaluate(() => localStorage.getItem('scadarina_draft'))).toContain('// keep me');
  await otherTab.close();

  page.once('dialog', (dialog) => dialog.accept()); // leave-page warning, if the browser shows one
  await page.reload();
  await page.waitForSelector('.cm-editor', { state: 'attached' });
  await expect(page.locator('#draft-bar')).toBeVisible();
  await expect(page.locator('#draft-bar')).toContainText('Unsaved draft of standard');
  await expect(page.locator('.cm-content')).toBeVisible(); // the code editor opened with the offer
  expect(await getCode(page)).not.toContain('// keep me'); // nothing is restored silently

  // Edits made while the offer is open do not replace the stored draft.
  await typeAtEnd(page, '\n// typed while the offer is open');
  await page.waitForTimeout(1500);
  const stored = await page.evaluate(() => localStorage.getItem('scadarina_draft'));
  expect(stored).toContain('// keep me');
  expect(stored).not.toContain('typed while');

  page.once('dialog', (dialog) => dialog.accept()); // give up the edits typed just now
  await page.click('#draftRestoreBtn');
  expect(await getCode(page)).toContain('// keep me');
  await expect(page.locator('#draft-bar')).toBeHidden();
  await expect(page.locator('#file-title')).toHaveClass(/modified/);
});

test('File -> New from template fills the parameter panel, which follows typing', async ({ page }) => {
  await gotoApp(page);
  await menu(page, 'file', 'file-new-template');
  await expect(page.locator('#file-title')).toHaveText('template');
  const items = page.locator('#controls-container .param-item');
  await expect(page.locator('#controls-container details')).toHaveCount(5);
  await expect(items).toHaveCount(14);
  await page.locator('#controls-container summary').nth(1).click(); // open "Dimensions"

  // The panel follows the code while it is typed, without leaving the editor.
  await openCodeEditor(page);
  await page.focus('.cm-content');
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('extra = 1;\n');
  await expect(items).toHaveCount(15);
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(page.locator('#controls-container details[open] summary')).toHaveText(['Dimensions']);

  // The template has no name yet: Save asks for one.
  page.once('dialog', (dialog) => dialog.accept('from-template'));
  await page.keyboard.press('Control+s');
  await waitForStatus(page, /Saved from-template\.scad/);
});

test('Render, View and Help menus: engine choice, full render, stop, hidden panel, about', async ({ page }) => {
  await gotoApp(page);
  await page.click('[data-menu="render"]');
  await expect(page.locator('[data-item="render-stop"]')).toBeDisabled(); // nothing is rendering
  await expect(page.locator('[data-item="render-engine-stable"]')).toHaveAttribute('aria-checked', 'true');
  await page.click('[data-item="render-engine-nightly"]');
  await page.click('[data-menu="render"]');
  await expect(page.locator('[data-item="render-engine-nightly"]')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu-item:visible')).toHaveCount(0);

  await page.click('#renderBtn');
  await waitForStatus(page, /render completed/);
  await expect(page.locator('#engine-log-summary')).toContainText('nightly');

  // The menu bar stays reachable with the parameters panel hidden; choices survive a reload.
  await menu(page, 'view', 'view-parameters');
  await expect(page.locator('#sidebar-left')).toHaveClass(/collapsed/);
  await page.reload();
  await page.waitForSelector('.cm-editor', { state: 'attached' });
  await expect(page.locator('#sidebar-left')).toHaveClass(/collapsed/);
  await page.click('[data-menu="render"]');
  await expect(page.locator('[data-item="render-engine-nightly"]')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await page.click('[data-menu="view"]');
  await expect(page.locator('[data-item="view-parameters"]')).toHaveAttribute('aria-checked', 'false');
  await page.click('[data-item="view-parameters"]');
  await expect(page.locator('#sidebar-left')).not.toHaveClass(/collapsed/);

  // Help: the dialogs open and close; About names the version and the project.
  await menu(page, 'help', 'help-shortcuts');
  await expect(page.locator('#help-dialog')).toContainText('Ctrl+Shift+Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('#help-dialog')).toBeHidden();
  await menu(page, 'help', 'help-about');
  await expect(page.locator('#help-dialog')).toContainText('SCADarina 1.2');
  await expect(page.locator('#help-dialog a')).toHaveAttribute('href', 'https://github.com/CameraRick/SCADarina');
  await page.click('#help-close');
  await expect(page.locator('#help-dialog')).toBeHidden();
});

test('library files can be browsed and read, but not changed', async ({ page }) => {
  await gotoApp(page);
  const model = await getCode(page);

  // The file panel switches to the libraries folder, without any action that writes.
  await page.click('#browserLibrariesBtn');
  await expect(page.locator('#modelsCurrentPath')).toHaveText('/libraries');
  await expect(page.locator('#newFolderBtn')).toBeHidden();
  await expect(page.locator('#modelsUploadBtn')).toBeHidden();
  await page.locator('#models-list .file-name-label', { hasText: 'goodlib' }).click();
  await expect(page.locator('#modelsCurrentPath')).toHaveText('/libraries/goodlib');
  await expect(page.locator('#models-list .file-name-label', { hasText: 'shapes.scad' })).toBeVisible();
  await expect(page.locator('#models-list .file-actions')).toHaveCount(0);

  // A library file is shown next to the model, not instead of it.
  await page.locator('#models-list .file-name-label', { hasText: 'shapes.scad' }).click();
  await expect(page.locator('#peek-bar')).toContainText('goodlib/shapes.scad');
  await expect(page.locator('#peek-view .cm-content')).toContainText('module rounded_plate');
  await expect(page.locator('#editor')).toBeHidden();
  await page.focus('#peek-view .cm-content');
  await page.keyboard.type('zzz');
  await page.keyboard.press('Backspace');
  await expect(page.locator('#peek-view .cm-content')).toContainText('// A small library used by the checks.');
  await expect(page.locator('#peek-view .cm-content')).not.toContainText('zzz');
  expect(await getCode(page)).toBe(model);
  await expect(page.locator('#file-title')).not.toHaveClass(/modified/);
  // Editing commands wait until the model's code is back on screen.
  await page.click('[data-menu="edit"]');
  await expect(page.locator('[data-item="edit-format"]')).toBeDisabled();
  await expect(page.locator('[data-item="edit-undo"]')).toBeDisabled();
  await page.keyboard.press('Escape');

  // Parameters and rendering keep acting on the model.
  const teeth = page.locator('.param-item').filter({ has: page.locator('.param-name', { hasText: /^teeth$/ }) });
  await teeth.locator('input[type=number]').fill('33');
  expect(await getCode(page)).toContain('teeth = 33;');
  await expect(page.locator('#peek-view .cm-content')).toContainText('module rounded_plate');

  // Back to the model, and back to the models folder with its actions.
  await page.click('#peekCloseBtn');
  await expect(page.locator('#peek-bar')).toBeHidden();
  await expect(page.locator('#editor .cm-content')).toContainText('teeth = 33;');
  await expect(page.locator('.cm-editor')).toHaveCount(1);
  await page.click('#browserModelsBtn');
  await expect(page.locator('#modelsCurrentPath')).toHaveText('/models');
  await expect(page.locator('#newFolderBtn')).toBeVisible();

  // Opening a model closes a library file that is still shown.
  await page.click('#browserLibrariesBtn');
  await expect(page.locator('#modelsCurrentPath')).toHaveText('/libraries/goodlib'); // where it was left
  await page.locator('#models-list .file-name-label', { hasText: 'shapes.scad' }).click();
  await expect(page.locator('#peek-bar')).toBeVisible();
  await openCode(page, 'other.scad', 'cube(3);\n');
  await expect(page.locator('#peek-bar')).toBeHidden();
  await expect(page.locator('#editor .cm-content')).toContainText('cube(3);');
});

test('Edit menu: format code, undo and redo', async ({ page }) => {
  const ugly = 'width=20;// [10:40]\nmodule box(w){\ncube([w,w,5],center=true);\n}\nbox(width);\n';
  const tidy = 'width = 20; // [10:40]\nmodule box(w) {\n  cube([w, w, 5], center = true);\n}\nbox(width);\n';
  await gotoApp(page);
  await openCodeEditor(page);
  await openCode(page, 'ugly.scad', ugly);
  await waitForStatus(page, /PREVIEW ONLY/);

  await menu(page, 'edit', 'edit-format');
  await waitForStatus(page, /code formatted/);
  expect(await getCode(page)).toBe(tidy);
  await expect(page.locator('#file-title')).toHaveClass(/modified/);
  // The parameter panel still writes to the right place.
  const width = page.locator('.param-item').filter({ has: page.locator('.param-name', { hasText: /^width$/ }) });
  await width.locator('input[type=number]').fill('30');
  expect(await getCode(page)).toBe(tidy.replace('width = 20;', 'width = 30;'));

  // Formatting is one step to undo, like the value before it.
  await menu(page, 'edit', 'edit-undo');
  expect(await getCode(page)).toBe(tidy);
  await menu(page, 'edit', 'edit-undo');
  expect(await getCode(page)).toBe(ugly);
  await menu(page, 'edit', 'edit-redo');
  expect(await getCode(page)).toBe(tidy);

  // The shortcut does the same; formatted code is left alone.
  await page.keyboard.press('Shift+Alt+F');
  await waitForStatus(page, /already formatted/);
  expect(await getCode(page)).toBe(tidy);

  // Code the formatter cannot read is not touched, and the line is named.
  await typeAtEnd(page, 'cube(1;\n');
  const broken = await getCode(page);
  await page.keyboard.press('Shift+Alt+F');
  await waitForStatus(page, /not formatted/);
  await expect(page.locator('#status')).toContainText('line 6');
  expect(await getCode(page)).toBe(broken);

  // New lines are indented the way the formatted code is: by two blanks.
  await page.focus('.cm-content');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('x');
  expect(await getCode(page)).toContain('module box(w) {\n  x\n  cube(');
});
