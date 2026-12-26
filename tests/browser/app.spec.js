import { test, expect } from '@playwright/test';
import { gotoApp, openCodeEditor, typeAtEnd, waitForStatus } from './helpers.js';

test('the page loads and the default model previews', async ({ page }) => {
  await gotoApp(page);
  await expect(page.locator('#status')).toContainText('PREVIEW ONLY');
  await expect(page.locator('.cm-editor')).toBeAttached();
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
});
