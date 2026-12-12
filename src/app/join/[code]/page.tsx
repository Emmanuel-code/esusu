import { createServiceSupabase } from '@/lib/supabase/service'
import JoinClient from './JoinClient'

export async function generateMetadata({ params }: { params: { code: string } }) {
  const supa = createServiceSupabase()
  const { data: group } = await supa.from('groups').select('name').eq('invite_code', params.code.toUpperCase()).maybeSingle()
  return { title: group ? `Join ${group.name} on Susu` : 'Invalid Invite' }
}

export default async function JoinPage({ params }: { params: { code: string } }) {
  const supa = createServiceSupabase()
  const cleanCode = params.code.toUpperCase()
  const { data: group } = await supa.from('groups')
    .select('id, name, amount, frequency, collateral, max_members, cycle_status, late_fee, grace_days, platform_fee_percent, rules_version, pay_before_join, guarantor_required, early_withdrawal_allowed, early_withdrawal_fee_percent, new_member_collect_last, trusted_circle')
    .eq('invite_code', cleanCode)
    .maybeSingle()

  if (!group) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#07090f', color: '#e8ecff', padding: 20 }}>
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 24, fontWeight: 900, marginBottom: 8, color: '#ff4d6d' }}>Link Expired or Invalid</h1>
          <p style={{ color: '#7a8aaa' }}>This invite code ({cleanCode}) does not exist. Ask the group admin for a fresh link.</p>
        </div>
      </div>
    )
  }

  const { count } = await supa.from('group_members')
    .select('id', { count: 'exact' })
    .eq('group_id', group.id)
    .eq('status', 'active')
    .neq('waitlist', true)

  return <JoinClient group={group} activeCount={count ?? 0} code={cleanCode} />
}
