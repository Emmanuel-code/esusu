// tests/e2e/auth.setup.ts
import { test as setup, expect } from '@playwright/test'

const AUTH_FILE = 'tests/e2e/.auth/user.json'
const PHONE = process.env.E2E_PHONE ?? '24 000 0001'
const CC    = process.env.E2E_CC    ?? '+233'
const OTP   = process.env.E2E_OTP   ?? '000000'

setup('authenticate', async ({ page }) => {
  await page.goto('/auth')
  await page.selectOption('select', CC)
  await page.fill('input[type="tel"]', PHONE)
  await page.click('button:has-text("Get OTP Code")')
  await expect(page.locator('text=Verify your number')).toBeVisible({ timeout:15_000 })
  const boxes = page.locator('input[inputmode="numeric"]')
  for (let i = 0; i < 6; i++) { await boxes.nth(i).fill(OTP[i]); await page.waitForTimeout(50) }
  await page.waitForURL('**/home', { timeout:15_000 })
  await page.context().storageState({ path:AUTH_FILE })
})
