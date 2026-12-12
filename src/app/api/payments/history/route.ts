import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const url = new URL(req.url)
  const groupId = url.searchParams.get('groupId')
  if (groupId && !z.string().uuid().safeParse(groupId).success) return apiErr('Invalid groupId', 400)
  const limitRaw = Number(url.searchParams.get('limit') ?? '50')
  const offsetRaw = Number(url.searchParams.get('offset') ?? '0')
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 100) : 50
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0

  let q = auth.supabase.from('transactions').select('*').eq('user_id', auth.userId)
    .order('initiated_at', { ascending: false }).range(offset, offset + limit - 1)
  if (groupId) q = q.eq('group_id', groupId)
  const { data, error } = await q
  if (error) return apiErr('Failed to fetch history', 500)
  return apiOk((data ?? []).map(toCamel))
}
