import { expect } from '@playwright/test';

// Waits until the status box shows a text matching `regex`.
export async function waitForStatus(page, regex, timeout = 120_000) {
  await expect(page.locator('#status')).toHaveText(regex, { timeout });
}

// Loads the app and waits for the preview of the default model.
export async function gotoApp(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.cm-editor', { state: 'attached' });
  await waitForStatus(page, /PREVIEW ONLY/);
}

// Chooses an entry of the menu bar.
export async function menu(page, menuId, itemId) {
  await page.click(`[data-menu="${menuId}"]`);
  await page.click(`[data-item="${itemId}"]`);
}

export async function openCodeEditor(page) {
  await page.click('[data-menu="view"]');
  const entry = page.locator('[data-item="view-code"]');
  if ((await entry.getAttribute('aria-checked')) === 'false') await entry.click();
  else await page.keyboard.press('Escape');
  await expect(page.locator('.cm-content')).toBeVisible();
}

// Loads code the way a user opens a local file; the app then starts a preview.
export async function openCode(page, name, code) {
  await page.setInputFiles('#fileInput', { name, mimeType: 'text/plain', buffer: Buffer.from(code) });
  await expect(page.locator('#file-title')).toHaveText(name);
}

// Types at the end of the code. The editor is focused directly: a click could land
// outside it once it has scrolled.
export async function typeAtEnd(page, text) {
  await page.focus('.cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

export async function getCode(page) {
  return page.evaluate(async () => (await import('/static/js/editor.js')).getCode());
}
