import { createServiceSupabase } from '@/lib/supabase/service'
import { redirect } from 'next/navigation'
import InviteClient from './InviteClient'

export async function generateMetadata({ params }: { params: { code: string } }) {
  const supa = createServiceSupabase()
  const { data: group } = await supa.from('groups').select('name').eq('invite_code', params.code.toUpperCase()).maybeSingle()
  return { title: group ? `Join ${group.name} on Susu` : 'Invalid Invite' }
}

export default async function InvitePage({ params }: { params: { code: string } }) {
  const supa = createServiceSupabase()
  const cleanCode = params.code.toUpperCase()

  // Safely fetch public info for the invite (bypass RLS for reading basic info only)
  const { data: group } = await supa.from('groups')
    .select('id, name, amount, frequency, collateral, max_members, cycle_status')
    .eq('invite_code', cleanCode)
    .maybeSingle()

  if (!group) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#07090f', color: '#e8ecff' }}>
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 24, fontWeight: 900, marginBottom: 8, color: '#ff4d6d' }}>Link Expired or Invalid</h1>
          <p style={{ color: '#7a8aaa' }}>This invite code ({cleanCode}) does not exist.</p>
        </div>
      </div>
    )
  }

  // Count active members to display spots remaining
  const { count } = await supa.from('group_members')
    .select('id', { count: 'exact' })
    .eq('group_id', group.id)
    .eq('status', 'active')
    .neq('waitlist', true)

  const activeCount = count ?? 0

  return <InviteClient group={group} activeCount={activeCount} code={cleanCode} />
}
