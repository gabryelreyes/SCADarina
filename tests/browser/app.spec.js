import { test, expect } from '@playwright/test';
import { getCode, gotoApp, openCodeEditor, typeAtEnd, waitForStatus } from './helpers.js';

test('the page loads and the default model previews', async ({ page }) => {
  await gotoApp(page);
  await expect(page.locator('#status')).toContainText('PREVIEW ONLY');
  await expect(page.locator('.cm-editor')).toBeAttached();

  // The panel shows the model's parameters, and a value set there is written into the code.
  const teeth = page.locator('.param-item').filter({ has: page.locator('.param-name', { hasText: /^teeth$/ }) });
  await teeth.locator('input[type=number]').fill('42');
  expect(await getCode(page)).toContain('teeth = 42;');
  await expect(page.locator('#file-title')).toHaveClass(/modified/);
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
