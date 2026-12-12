const withPWA = require('next-pwa')({
  dest: 'public',
  disable: process.env.NODE_ENV === 'development',
  register: true,
  skipWaiting: true,
  fallbacks: { document: '/offline' },
  // Never cache authenticated API responses on shared/resold phones.
  runtimeCaching: [
    { urlPattern: /\/api\//, handler: 'NetworkOnly', options: { precacheFallback: { fallbackURL: '/offline' } } },
    { urlPattern: /^https?:\/\/[^/]+\/$/, handler: 'NetworkFirst',
      options: { cacheName: 'pages', expiration: { maxEntries: 32, maxAgeSeconds: 86400 } } },
  ],
})

// Next dev (HMR / React Refresh) needs eval; production never does.
const scriptSrc = process.env.NODE_ENV === 'development'
  ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.paystack.co"
  : "script-src 'self' 'unsafe-inline' https://js.paystack.co"

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { remotePatterns: [{ protocol: 'https', hostname: '*.supabase.co' }] },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'X-Content-Type-Options',    value: 'nosniff' },
        { key: 'X-Frame-Options',           value: 'DENY' },
        { key: 'Referrer-Policy',           value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy',        value: 'camera=(self), microphone=(), geolocation=(), payment=(self "https://checkout.paystack.com"), usb=(), magnetometer=(), gyroscope=(), accelerometer=()' },
        { key: 'Content-Security-Policy',   value: `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://*.supabase.co; connect-src 'self' https://*.supabase.co https://api.paystack.co; frame-src https://checkout.paystack.com; frame-ancestors 'none'; form-action 'self'; object-src 'none'; base-uri 'self'` },
      ],
    }]
  },
}

module.exports = withPWA(nextConfig)
