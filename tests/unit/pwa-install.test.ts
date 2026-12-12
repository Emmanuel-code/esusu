import {
  INSTALL_DISMISS_MS,
  isDismissalActive,
  isIosDevice,
  isIosSafari,
  isStandaloneDisplay,
} from '../../src/lib/pwa-install'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
const IPADOS_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'

describe('isIosSafari', () => {
  it('detects iPhone Safari', () => {
    expect(isIosSafari(IPHONE_SAFARI, 5)).toBe(true)
  })
  it('rejects Chrome on iOS (cannot Add to Home Screen)', () => {
    expect(isIosSafari(IPHONE_CHROME, 5)).toBe(false)
  })
  it('rejects Android Chrome (gets the real install prompt instead)', () => {
    expect(isIosSafari(ANDROID_CHROME, 5)).toBe(false)
  })
  it('detects iPadOS reporting as a touch Mac', () => {
    expect(isIosDevice(IPADOS_AS_MAC, 5)).toBe(true)
    expect(isIosSafari(IPADOS_AS_MAC, 5)).toBe(true)
    expect(isIosDevice(IPADOS_AS_MAC, 0)).toBe(false)
  })
})

describe('isDismissalActive', () => {
  const now = 1_800_000_000_000
  it('no dismissal stored -> show', () => {
    expect(isDismissalActive(null, now)).toBe(false)
    expect(isDismissalActive('garbage', now)).toBe(false)
  })
  it('dismissed yesterday -> stay hidden', () => {
    expect(isDismissalActive(String(now - 24 * 60 * 60 * 1000), now)).toBe(true)
  })
  it('dismissed over 30 days ago -> may show again', () => {
    expect(isDismissalActive(String(now - INSTALL_DISMISS_MS - 1), now)).toBe(false)
  })
})

describe('isStandaloneDisplay', () => {
  it('standalone via display-mode or iOS navigator.standalone', () => {
    expect(isStandaloneDisplay(true, undefined)).toBe(true)
    expect(isStandaloneDisplay(false, true)).toBe(true)
    expect(isStandaloneDisplay(false, false)).toBe(false)
    expect(isStandaloneDisplay(false, undefined)).toBe(false)
  })
})
