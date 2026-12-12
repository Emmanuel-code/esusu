// Pure helpers for the PWA install prompt (unit-tested in tests/unit/pwa-install.test.ts).

export const INSTALL_DISMISSED_KEY = 'esusu-install-dismissed-at'
export const INSTALL_INSTALLED_KEY = 'esusu-install-installed'
/** After dismissing, don't nag again for 30 days. */
export const INSTALL_DISMISS_MS = 30 * 24 * 60 * 60 * 1000

export function isDismissalActive(dismissedAt: string | null, now: number): boolean {
  if (!dismissedAt) return false
  const t = Number(dismissedAt)
  if (!Number.isFinite(t) || t <= 0) return false
  return now - t < INSTALL_DISMISS_MS
}

/** iPhone/iPad/iPod, including iPadOS reporting itself as a touch Mac. */
export function isIosDevice(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1
}

/**
 * Safari on iOS is the only iOS browser that can Add to Home Screen.
 * Chrome/Firefox/Edge on iOS (CriOS/FxiOS/EdgiOS) cannot, so don't show
 * instructions that would dead-end there.
 */
export function isIosSafari(userAgent: string, maxTouchPoints = 0): boolean {
  if (!isIosDevice(userAgent, maxTouchPoints)) return false
  if (/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent)) return false
  return /Safari/i.test(userAgent)
}

export function isStandaloneDisplay(
  displayModeStandalone: boolean,
  navigatorStandalone: boolean | undefined,
): boolean {
  return displayModeStandalone || navigatorStandalone === true
}
