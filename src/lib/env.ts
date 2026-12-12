/**
 * Environment & URL Utilities
 * Handles switching between development and production modes.
 */

export const IS_DEV = process.env.NODE_ENV === 'development'
export const IS_PROD = process.env.NODE_ENV === 'production'

// Use forced production mode if specified (useful for testing production UI locally)
export const FORCE_PROD = process.env.NEXT_PUBLIC_FORCE_PROD === 'true'

export const APP_MODE: 'development' | 'production' = (IS_DEV && !FORCE_PROD) ? 'development' : 'production'

/**
 * Gets the base URL for the application.
 * Defaults to localhost in dev if no env var is set.
 */
export const getAppUrl = () => {
  if (typeof window !== 'undefined') {
    return window.location.origin
  }
  
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '')
  }
  
  return IS_DEV ? 'http://localhost:3000' : 'https://susu.vercel.app'
}

export const APP_URL = getAppUrl()

/**
 * Helper to determine if we should use "Simulator" mode for payments/SMS
 */
export const USE_SIMULATOR = IS_DEV || process.env.NEXT_PUBLIC_USE_SIMULATOR === 'true'
