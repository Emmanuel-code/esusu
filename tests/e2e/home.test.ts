// tests/e2e/home.test.ts
import { test, expect } from '@playwright/test'

test.describe('Home Page', () => {
  test('shows greeting and stats', async ({ page }) => {
    await page.goto('/home')
    await expect(page.locator('text=/Good (morning|afternoon|evening)/')).toBeVisible()
    await expect(page.locator('text=Total Saved')).toBeVisible()
    await expect(page.locator('text=Trust Score')).toBeVisible()
  })
  test('bottom nav has all tabs', async ({ page }) => {
    await page.goto('/home')
    await expect(page.locator('text=Home')).toBeVisible()
    await expect(page.locator('text=Groups')).toBeVisible()
    await expect(page.locator('text=Profile')).toBeVisible()
  })
  test('New Group button opens modal', async ({ page }) => {
    await page.goto('/home')
    await page.click('button:has-text("New Group")')
    await expect(page.locator('text=Create Susu Group')).toBeVisible()
    await page.keyboard.press('Escape')
  })
  test('Join by Code button opens modal', async ({ page }) => {
    await page.goto('/home')
    await page.click('button:has-text("Join by Code")')
    await expect(page.locator('text=Join by Invite Code')).toBeVisible()
    await page.keyboard.press('Escape')
  })
  test('notification bell is present', async ({ page }) => {
    await page.goto('/home')
    await expect(page.locator('button:has-text("🔔")')).toBeVisible()
  })
  test('Create Group submit disabled without name', async ({ page }) => {
    await page.goto('/home')
    await page.click('button:has-text("New Group")')
    await expect(page.locator('button:has-text("Create Group")')).toBeDisabled()
  })
})

// tests/e2e/groups.test.ts
test.describe('Groups', () => {
  test('groups list page loads', async ({ page }) => {
    await page.goto('/groups')
    await expect(page.locator('h1:has-text("All Groups")')).toBeVisible()
    await expect(page.locator('button:has-text("New Group")')).toBeVisible()
  })
  test('group detail shows tabs', async ({ page }) => {
    await page.goto('/groups')
    const links = page.locator('a[href^="/groups/"]')
    if (await links.count() > 0) {
      await links.first().click()
      await expect(page.locator('button:has-text("members")')).toBeVisible({ timeout:8000 })
      await expect(page.locator('button:has-text("payouts")')).toBeVisible()
      await expect(page.locator('button:has-text("activity")')).toBeVisible()
    }
  })
  test('activity tab switches content', async ({ page }) => {
    await page.goto('/groups')
    const links = page.locator('a[href^="/groups/"]')
    if (await links.count() > 0) {
      await links.first().click()
      await page.waitForSelector('button:has-text("activity")', { timeout:8000 })
      await page.click('button:has-text("activity")')
      await expect(page.locator('button:has-text("activity")')).toHaveCSS('color', 'rgb(232, 236, 255)')
    }
  })
})

// tests/e2e/profile.test.ts
test.describe('Profile', () => {
  test('loads overview section', async ({ page }) => {
    await page.goto('/profile')
    await expect(page.locator('text=Overview')).toBeVisible({ timeout:8000 })
    await expect(page.locator('text=Trust Score')).toBeVisible()
  })
  test('sidebar navigation works', async ({ page }) => {
    await page.goto('/profile')
    await page.waitForSelector('text=Overview', { timeout:8000 })
    await page.click('text=Edit Profile')
    await expect(page.locator('text=Full Name')).toBeVisible()
    await page.click('text=ID Verification')
    await expect(page.locator('text=Ghana Card')).toBeVisible()
    await page.click('text=Payment Methods')
    await expect(page.locator('text=Add MoMo')).toBeVisible()
    await page.click('text=Analytics')
    await expect(page.locator('text=Trust Score Breakdown')).toBeVisible()
  })
  test('premium modal opens', async ({ page }) => {
    await page.goto('/profile')
    await page.waitForSelector('text=Get Premium', { timeout:8000 })
    await page.click('text=Get Premium')
    await expect(page.locator('text=Susu Premium')).toBeVisible()
    await expect(page.locator('text=$9.99')).toBeVisible()
    await page.keyboard.press('Escape')
  })
  test('AI advisor opens', async ({ page }) => {
    await page.goto('/profile')
    await page.waitForSelector('text=Open Advisor', { timeout:8000 })
    await page.click('text=Open Advisor')
    await expect(page.locator('text=AI Susu Advisor')).toBeVisible()
    await page.keyboard.press('Escape')
  })
})
