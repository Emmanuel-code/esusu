// Shared phone normalization. Canonical stored form: +<cc><national>,
// e.g. +233241234567. Ghana national numbers are 9 digits (no trunk 0).

function validNational(cc: string, national: string): boolean {
  if (!/^[1-9]\d*$/.test(national)) return false
  if (cc === '233') return national.length === 9
  return national.length >= 7 && national.length <= 12
}

/**
 * normalizePhone('+233', '024 123 4567') === '+233241234567'
 * Accepts input with +, 00, country code, or trunk 0 already present.
 * Returns null when the number cannot be valid for the country code.
 */
export function normalizePhone(countryCode: string, input: string): string | null {
  if (typeof input !== 'string' || typeof countryCode !== 'string') return null
  const cc = countryCode.replace(/\D/g, '')
  if (!/^[1-9]\d{0,3}$/.test(cc)) return null

  const trimmed = input.trim()
  const hadIntlPrefix = trimmed.startsWith('+') || trimmed.startsWith('00')
  let digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('00')) digits = digits.slice(2)
  if (!digits) return null

  let national: string
  if (hadIntlPrefix) {
    if (!digits.startsWith(cc)) return null
    national = digits.slice(cc.length)
  } else if (digits.startsWith('0')) {
    national = digits.slice(1) // strip trunk 0
  } else if (
    digits.startsWith(cc) &&
    validNational(cc, digits.slice(cc.length)) &&
    // Only strip a bare cc when the remainder is a plausible national
    // number AND the whole string is too long to be one itself
    // (Ghana: 12 digits total vs 9-digit national).
    (cc === '233' ? digits.length === 12 : digits.length > 12)
  ) {
    national = digits.slice(cc.length)
  } else {
    national = digits
  }

  if (!validNational(cc, national)) return null
  return `+${cc}${national}`
}

/**
 * Normalize a single-field phone (invite / payment method) where the
 * country code may be embedded. Defaults to Ghana for local formats.
 */
export function normalizeAnyPhone(input: string, defaultCountryCode = '+233'): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    const digits = trimmed.replace(/\D/g, '').replace(/^00/, '')
    // Ghana first (exact 9-digit national check), else generic E.164-ish.
    const gh = normalizePhone('+233', trimmed)
    if (gh) return gh
    if (/^[1-9]\d{7,14}$/.test(digits)) return `+${digits}`
    return null
  }
  return normalizePhone(defaultCountryCode, trimmed)
}

/** Ghana MoMo account number in Paystack local format: 0XXXXXXXXX. */
export function toGhanaLocalAccount(input: string): string | null {
  const normalized = normalizeAnyPhone(input)
  if (!normalized || !normalized.startsWith('+233')) return null
  return `0${normalized.slice(4)}`
}
