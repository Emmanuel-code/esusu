// supabase/seed.ts — Development seed
// Run: npm run db:seed
import { createClient } from '@supabase/supabase-js'

// HARD GUARD: seed data must never touch a hosted/production database.
{
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  let host = ''
  try { host = new URL(url).hostname } catch { /* handled below */ }
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host)
  if (process.env.NODE_ENV === 'production' || !isLocal) {
    console.error(`Refusing to seed: NEXT_PUBLIC_SUPABASE_URL host "${host || '(invalid)'}" is not localhost. Seed is local-development only.`)
    process.exit(1)
  }
}

const supa = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

async function seed() {
  console.log('🌱 Seeding dev database…\n')

  // ── 1. Users ──────────────────────────────────────────
  const { data:users, error:uErr } = await supa.from('users').insert([
    { id:'00000000-0000-0000-0000-000000000001', phone:'+233245678901', country_code:'+233', name:'Efua Tetteh',  is_premium:false, verification_status:'pending',    trust_score:88, total_contributed:1800, total_collected:1200, on_time_payments:9, total_payments:10, rounds_completed:9,  streak:4  },
    { id:'00000000-0000-0000-0000-000000000002', phone:'+233245678902', country_code:'+233', name:'Ama Owusu',   is_premium:true,  premium_plan:'monthly', premium_expires_at:new Date(Date.now()+30*864e5).toISOString(), verification_status:'verified', trust_score:97, total_contributed:2400, total_collected:1200, on_time_payments:12, total_payments:12, rounds_completed:12, streak:12 },
    { id:'00000000-0000-0000-0000-000000000003', phone:'+233245678903', country_code:'+233', name:'Kwame Asante', is_premium:false, verification_status:'verified',    trust_score:89, total_contributed:1600, total_collected:1200, on_time_payments:8,  total_payments:9,  rounds_completed:8,  streak:2  },
    { id:'00000000-0000-0000-0000-000000000004', phone:'+233245678904', country_code:'+233', name:'Abena Mensah', is_premium:false, verification_status:'verified',    trust_score:94, total_contributed:1800, total_collected:1200, on_time_payments:9,  total_payments:9,  rounds_completed:9,  streak:9  },
    { id:'00000000-0000-0000-0000-000000000005', phone:'+233245678905', country_code:'+233', name:'Nana Frimpong',is_premium:false, verification_status:'unverified',  trust_score:92, total_contributed:1400, total_collected:0,    on_time_payments:7,  total_payments:7,  rounds_completed:7,  streak:7  },
    { id:'00000000-0000-0000-0000-000000000006', phone:'+233245678906', country_code:'+233', name:'Yaa Darko',   is_premium:false, verification_status:'unverified',  trust_score:61, total_contributed:400,  total_collected:0,    on_time_payments:2,  total_payments:4,  rounds_completed:2,  streak:0  },
  ]).select()
  if (uErr) { console.error('Users:', uErr.message); process.exit(1) }
  console.log(`✓ ${users?.length} users`)

  // ── 2. Payment methods ────────────────────────────────
  await supa.from('payment_methods').insert([
    { user_id:'00000000-0000-0000-0000-000000000001', type:'momo', provider:'MTN MoMo',     number:'+233245678901', label:'MTN · 8901', is_default:true  },
    { user_id:'00000000-0000-0000-0000-000000000002', type:'momo', provider:'Vodafone Cash', number:'+233245678902', label:'Voda · 8902', is_default:true },
  ])
  console.log('✓ Payment methods')

  // ── 3. Active group (Round 4 — user 1 is collecting) ─
  const { data:g1 } = await supa.from('groups').insert({
    id:'10000000-0000-0000-0000-000000000001', name:'Kumasi Friends Circle', emoji:'🌍',
    created_by:'00000000-0000-0000-0000-000000000001', frequency:'monthly', amount:200,
    max_members:6, collateral:100, late_fee:15, grace_days:5,
    cycle_status:'active', current_round:4, start_date:'2026-01-01', next_payout_date:'2026-05-01',
  }).select().single()

  const { data:m1 } = await supa.from('group_members').insert([
    { group_id:g1!.id, user_id:'00000000-0000-0000-0000-000000000002', position:1, status:'active', is_premium:true,  has_collected:true,  collateral_paid:true  },
    { group_id:g1!.id, user_id:'00000000-0000-0000-0000-000000000003', position:2, status:'active', is_premium:false, has_collected:true,  collateral_paid:true  },
    { group_id:g1!.id, user_id:'00000000-0000-0000-0000-000000000004', position:3, status:'active', is_premium:false, has_collected:true,  collateral_paid:true  },
    { group_id:g1!.id, user_id:'00000000-0000-0000-0000-000000000001', position:4, status:'active', is_premium:false, has_collected:false, collateral_paid:true  },
    { group_id:g1!.id, user_id:'00000000-0000-0000-0000-000000000005', position:5, status:'active', is_premium:false, has_collected:false, collateral_paid:true  },
    { group_id:g1!.id, user_id:'00000000-0000-0000-0000-000000000006', position:6, status:'active', is_premium:false, has_collected:false, collateral_paid:true  },
  ]).select()

  const collectorMember = m1!.find(m => m.position === 4)!
  const { data:round4 } = await supa.from('rounds').insert({
    group_id:g1!.id, round_number:4, collector_id:collectorMember.id,
    due_date:'2026-05-01', status:'open', total_pot:1200, total_collected:600,
  }).select().single()

  await supa.from('round_contributions').insert(m1!.map(m => ({
    round_id:round4!.id, member_id:m.id,
    amount_due:  m.position === 4 ? 0 : 200,
    amount_paid: m.position === 1 ? 200 : m.position === 2 ? 200 : m.position === 3 ? 200 : 0,
    is_exempt:   m.position === 4,
    due_date:    '2026-05-01',
    paid_at:     m.position <= 3 ? new Date().toISOString() : null,
  })))

  await supa.from('group_logs').insert([
    { group_id:g1!.id, type:'start',   text:'Group filled (6/6). Cycle auto-started.' },
    { group_id:g1!.id, type:'payout',  text:'Round 1 — Ama Owusu collected GHS 1,200.' },
    { group_id:g1!.id, type:'payout',  text:'Round 2 — Kwame Asante collected GHS 1,200.' },
    { group_id:g1!.id, type:'payout',  text:'Round 3 — Abena Mensah collected GHS 1,200.' },
    { group_id:g1!.id, type:'info',    text:'Round 4 underway. Efua Tetteh is collecting.' },
  ])
  console.log('✓ Active group (Round 4, Efua collecting)')

  // ── 4. Filling group ──────────────────────────────────
  const { data:g2 } = await supa.from('groups').insert({
    id:'10000000-0000-0000-0000-000000000002', name:'Lagos Tech Savers', emoji:'💻',
    created_by:'00000000-0000-0000-0000-000000000001', frequency:'weekly',
    amount:50, max_members:5, collateral:25, late_fee:5, grace_days:2, cycle_status:'filling',
  }).select().single()
  await supa.from('group_members').insert([
    { group_id:g2!.id, user_id:'00000000-0000-0000-0000-000000000001', position:1, status:'active', collateral_paid:true  },
    { group_id:g2!.id, user_id:'00000000-0000-0000-0000-000000000003', position:2, status:'active', collateral_paid:false },
  ])
  await supa.from('group_logs').insert({ group_id:g2!.id, type:'info', text:'Group created. Waiting for 3 more members (2/5).' })
  console.log('✓ Filling group (2/5 members)')

  // ── 5. Notifications ──────────────────────────────────
  await supa.from('notifications').insert([
    { user_id:'00000000-0000-0000-0000-000000000001', type:'reminder', title:'Contribution Due',  body:'Round 4 payment for Kumasi Friends Circle due in 3 days.', read:false },
    { user_id:'00000000-0000-0000-0000-000000000001', type:'payout',   title:'Payout Scheduled 🎯', body:'Your collection of GHS 1,200 is due May 1st.', read:true  },
    { user_id:'00000000-0000-0000-0000-000000000001', type:'system',   title:'ID Under Review',   body:'Ghana Card submitted. Verification takes 24–48 hrs.', read:true  },
  ])
  console.log('✓ Notifications\n')

  console.log('✅ Seed complete!')
  console.log('   Test phone:    +233245678901')
  console.log('   Active group:  Kumasi Friends Circle (Round 4, user collecting)')
  console.log('   Filling group: Lagos Tech Savers (2/5)')
}

seed().catch(e => { console.error('Seed failed:', e); process.exit(1) })
