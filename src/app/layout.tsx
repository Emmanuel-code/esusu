import type { Metadata, Viewport } from 'next'
import { Providers } from '@/components/layout/Providers'
import Script from 'next/script'
import './globals.css'

export const metadata: Metadata = {
  title:       'eSusu — Community Savings',
  description: 'Rotating savings groups in Ghana',
  icons:       { icon: [{ url:'/favicon.ico', sizes:'32x32' }, { url:'/icon-192.png', sizes:'192x192', type:'image/png' }], apple: '/icon-192.png' },
  manifest:    '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'eSusu',
  },
}
export const viewport: Viewport = { width:'device-width', initialScale:1, themeColor:'#07090f' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Script src="https://js.paystack.co/v2/inline.js" strategy="beforeInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
