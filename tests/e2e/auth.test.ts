// tests/e2e/auth.test.ts
import { test, expect } from '@playwright/test'
test.use({ storageState: { cookies:[], origins:[] } })

test.describe('Auth Flow', () => {
  test('redirects unauthenticated to /auth', async ({ page }) => {
    await page.goto('/home')
    await page.waitForURL('**/auth', { timeout:8000 })
    expect(page.url()).toContain('/auth')
  })
  test('shows logo, form fields', async ({ page }) => {
    await page.goto('/auth')
    await expect(page.locator('text=Susu')).toBeVisible()
    await expect(page.locator('text=Sign in')).toBeVisible()
    await expect(page.locator('text=Country')).toBeVisible()
    await expect(page.locator('text=Phone Number')).toBeVisible()
  })
  test('country dropdown has West African countries', async ({ page }) => {
    await page.goto('/auth')
    const opts = await page.locator('select option').allTextContents()
    expect(opts.some(o => o.includes('Ghana'))).toBe(true)
    expect(opts.some(o => o.includes('Nigeria'))).toBe(true)
  })
  test('OTP button disabled without phone', async ({ page }) => {
    await page.goto('/auth')
    await expect(page.locator('button:has-text("Get OTP Code")')).toBeDisabled()
  })
  test('OTP button enabled with phone', async ({ page }) => {
    await page.goto('/auth')
    await page.fill('input[type="tel"]', '24 000 0001')
    await expect(page.locator('button:has-text("Get OTP Code")')).toBeEnabled()
  })
  test('back button returns to phone screen', async ({ page }) => {
    await page.goto('/auth')
    await page.fill('input[type="tel"]', '24 000 0001')
    await page.click('button:has-text("Get OTP Code")')
    await page.waitForSelector('text=Verify your number', { timeout:15_000 })
    await page.click('text=← Back')
    await expect(page.locator('text=Sign in')).toBeVisible()
  })
  test('OTP countdown shown after send', async ({ page }) => {
    await page.goto('/auth')
    await page.fill('input[type="tel"]', '24 000 0001')
    await page.click('button:has-text("Get OTP Code")')
    await expect(page.locator('text=/Resend in \\d+s/')).toBeVisible({ timeout:15_000 })
  })
  test('security notice shown', async ({ page }) => {
    await page.goto('/auth')
    await expect(page.locator('text=256-bit encrypted')).toBeVisible()
    await expect(page.locator('text=Twilio')).toBeVisible()
  })
})
