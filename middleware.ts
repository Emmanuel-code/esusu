import { NextRequest, NextResponse } from 'next/server'

// Public pages + unauthenticated API entry points. Everything else
// needs a Bearer token (API) or the susu_token cookie (pages); the
// route handlers themselves verify the token.
const PUBLIC_PAGES = ['/auth', '/join', '/invite', '/privacy', '/terms', '/support', '/offline', '/rules']
const PUBLIC_API = [
  '/api/auth/send-otp',
  '/api/auth/verify-otp',
  '/api/auth/login',
  '/api/auth/signup',
  '/api/payments/callback', // Paystack redirect; display-only handler
]
const WEBHOOK = ['/api/webhooks/', '/api/cron/']
const STATIC = ['/_next/', '/favicon', '/manifest', '/icon', '/apple', '/robots', '/sitemap']

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (STATIC.some(p => pathname.startsWith(p))) return NextResponse.next()
  if (WEBHOOK.some(p => pathname.startsWith(p))) return NextResponse.next()
  if (PUBLIC_API.some(p => pathname === p)) return NextResponse.next()
  if (PUBLIC_PAGES.some(p => pathname === p || pathname.startsWith(p + '/'))) return NextResponse.next()

  if (pathname === '/') {
    const tok = req.cookies.get('susu_token')?.value || req.headers.get('authorization')?.slice(7)
    return NextResponse.redirect(new URL(tok ? '/home' : '/auth', req.url))
  }

  if (pathname.startsWith('/api/')) {
    if (!req.headers.get('authorization')?.startsWith('Bearer '))
      return NextResponse.json({ data: null, error: 'Unauthorized', status: 401 }, { status: 401 })
    return NextResponse.next()
  }

  const tok = req.cookies.get('susu_token')?.value
  if (!tok) return NextResponse.redirect(new URL('/auth', req.url))
  return NextResponse.next()
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] }
