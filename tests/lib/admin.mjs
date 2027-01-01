import { expect } from '@playwright/test';
export async function adminIn(page, backend, email = 'boss@example.com') {
  const u = await backend.user(email, { admin: true }); backend.passwords.set(email, 'correct horse');
  await page.goto('/admin.html');
  await page.locator('#email').fill(email); await page.locator('#pw').fill('correct horse');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#app')).toBeVisible();
  return u;
}
