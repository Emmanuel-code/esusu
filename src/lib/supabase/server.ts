import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

export async function createServerSupabase() {
    const cookieStore = await cookies()

    return createServerClient(URL, ANON, {
        cookies: {
            get: (n) => cookieStore.get(n)?.value,
            set: (n, v, o) => {
                try {
                    cookieStore.set({ name: n, value: v, ...o })
                } catch { }
            },
            remove: (n, o) => {
                try {
                    cookieStore.set({ name: n, value: '', ...o })
                } catch { }
            },
        },
    })
}
