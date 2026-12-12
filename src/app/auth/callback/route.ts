import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get('code')
  const invite = requestUrl.searchParams.get('invite')
  const dest = invite ? `/join/${encodeURIComponent(invite)}` : '/home'
  const response = NextResponse.redirect(new URL(dest, requestUrl.origin))

  if (!code) return NextResponse.redirect(new URL('/auth', requestUrl.origin))

  const cookieStore = cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get: (name: string) => cookieStore.get(name)?.value,
        set: (name: string, value: string, options: Record<string, unknown>) => {
          response.cookies.set({ name, value, ...options })
        },
        remove: (name: string, options: Record<string, unknown>) => {
          response.cookies.set({ name, value: '', ...options })
        },
      },
    },
  )

  const { data, error } = await supabase.auth.exchangeCodeForSession(code)
  if (error || !data.session) {
    return NextResponse.redirect(new URL('/auth?error=oauth', requestUrl.origin))
  }
  // Middleware page-gate + Bearer API both use this token; the client
  // copies it from the cookie into localStorage (syncTokenFromCookie).
  response.cookies.set('susu_token', data.session.access_token, {
    path: '/', maxAge: 60 * 60 * 24 * 7, sameSite: 'lax',
    secure: requestUrl.protocol === 'https:',
  })
  return response
}
