// users/profile/route.ts
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data, error } = await auth.supabase.from('users').select('*').eq('id', auth.userId).single()
  if (error || !data) return apiErr('Profile not found', 404)
  return apiOk(toCamel(data))
} 

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const schema = z.object({ 
    name: z.string().min(2).max(80).optional(), 
    avatarUrl: z.string().url().optional(),
    phone: z.string().min(7).max(20).optional()
  })
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const updates: Record<string, unknown> = {}
  if (p.data.name) updates.name = p.data.name
  if (p.data.avatarUrl) updates.avatar_url = p.data.avatarUrl
  if (p.data.phone) updates.phone = p.data.phone
  
  if (!Object.keys(updates).length) return apiErr('No fields to update', 400)
  const { data, error } = await auth.supabase.from('users').update(updates).eq('id', auth.userId).select().single()
  if (error || !data) return apiErr('Failed to update profile', 500)
  return apiOk(toCamel(data))
}
export async function PUT(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { name, avatarUrl } = await req.json().catch(() => ({}))
  const { data, error } = await auth.supabase.from('users').update({ name, avatar_url: avatarUrl }).eq('id', auth.userId).select().single()
  if (error) return apiErr(error.message, 500)
  return apiOk(toCamel(data))
}
