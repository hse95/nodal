import { test, expect, Page } from '@playwright/test';

/** Autosave: the work is kept in the browser as it changes, restored on the next visit, and can be cleared. */
const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const height = (page: Page) => page.locator('.node', { hasText: 'Height [m]' }).first().locator('input.num');

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); }); });

test('a change is saved about a second later, restored on the next visit with an Undo, and the layout comes back too', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  await height(page).fill('4.5'); await height(page).press('Enter');
  await expect(page.locator('.autosave-state')).toHaveText('Saving…');
  await expect(page.locator('.autosave-state')).toHaveText('Saved', { timeout: 5000 });
  await page.locator('.layout-btns button[aria-label="Maximize canvas"]').click();   // the window layout is saved too
  await expect(page.locator('.autosave-state')).toHaveText('Saved', { timeout: 5000 });

  await page.goto('/'); await ready(page);
  await expect(page.locator('.toast')).toContainText('Restored your last session');
  await expect(height(page)).toHaveValue('4.5');
  await expect(page.locator('.layout-btns button[aria-label="Maximize canvas"]')).toHaveClass(/on/);
  // Undo goes back to the start: an empty project with the start screen.
  await page.locator('.toast .toast-act', { hasText: 'Undo' }).click();
  await expect(page.locator('.st')).toBeVisible(); await expect(page.locator('.node')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('a change made just before leaving the page is not lost', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  await height(page).fill('5.25'); await height(page).press('Enter');
  await page.goto('/');                                   // well inside the one-second wait: the page-hide save keeps it
  await ready(page);
  await expect(height(page)).toHaveValue('5.25');
});

test('File > Clear autosave deletes the stored copy; the open work stays', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  await height(page).fill('4.75'); await height(page).press('Enter');
  await expect(page.locator('.autosave-state')).toHaveText('Saved', { timeout: 5000 });
  await page.locator('.menu-btn', { hasText: 'File' }).click();
  await page.locator('.menu-drop button', { hasText: 'Clear autosave' }).click();
  await expect(page.locator('.toast')).toContainText('Autosave cleared');
  await expect(height(page)).toHaveValue('4.75');
  const stored = await page.evaluate(() => new Promise<unknown>(res => { const r = indexedDB.open('nodal', 1); r.onsuccess = () => { const g = r.result.transaction('projects').objectStore('projects').get('autosave'); g.onsuccess = () => res(g.result ?? null); }; }));
  expect(stored).toBeNull();
  await page.goto('/'); await expect(page.locator('.st')).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(0); await expect(page.locator('.node')).toHaveCount(0);
});
