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

export async function openCodeEditor(page) {
  const isOpen = await page.locator('#sidebar-right').evaluate((el) => el.classList.contains('open'));
  if (!isOpen) await page.click('#toggleCodeBtn');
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
