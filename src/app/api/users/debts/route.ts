import { NextRequest } from 'next/server'
import { apiOk, requireAuth, toCamel } from '@/lib/api-helpers'
import { debtOutstanding } from '@/lib/failsafe-server'

// My debt ledger: what I owe, what was seized/repaid, what's left.
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data } = await auth.supabase.from('member_debts')
    .select('*, groups(name)')
    .eq('user_id', auth.userId)
    .order('created_at', { ascending: false })
  const debts = (data ?? []).map((d: any) => ({
    ...(toCamel(d) as any),
    outstanding: debtOutstanding(d),
    groupName: d.groups?.name ?? null,
  }))
  return apiOk(debts)
}
