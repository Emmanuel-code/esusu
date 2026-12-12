'use client'
// All group modals + AIAdvisor in one file

import { useState, useEffect, useRef, useCallback } from 'react'
import { Modal, Btn, Inp, Sel, Lbl, Avatar, Bar, Tag } from '@/components/ui'
import { PaymentFlow } from '@/components/payments/PaymentFlow'
import { useCreateGroup, useInviteMember, useExitMember, useAiChat, useSendOtp, useLinkPhone, useWithdrawEarly, usePaymentMethods, normalizeGhanaPhone, GHANA_CC } from '@/hooks'
import { useStore } from '@/store'
import type { Group, GroupMember, PaymentMethod } from '@/types'
import { withdrawAvailable, TRANSFER_FEE_GHS, effectiveEarlyWithdrawalFeePercent } from '@/lib/failsafe'

const C = { teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',goldD:'#3d2800',green:'#22d17a',greenD:'#052e1a',red:'#ff4d6d',orange:'#ff8c42',purple:'#a78bfa',text:'#e8ecff',sub:'#7a8aaa',muted:'#94a8cc',sf:'#0c0f1c',card:'#111827',border:'#1e2a3a',premBg:'#1a1000',premBdr:'rgba(245,166,35,.22)' }
const FD = "'Playfair Display',Georgia,serif"
const fmts = (n:number) => `GHS ${Number(n).toLocaleString('en-GH',{maximumFractionDigits:0})}`
const fmt2 = (n:number) => `GH₵${Number(n).toFixed(2)}`

// ── PremiumModal ──────────────────────────────────────────
// Prices are set by the server (GH₵49/mo, GH₵399/yr, charged in GHS);
// the amounts here are display only and sent as metadata.plan.
const PERKS=[
 {i:'⚡',t:'Early Withdrawals',d:'Withdraw from contributions already paid in during your collection round, instead of waiting for the full pot.'},
 {i:'💰',t:'0% Payout Fee',d:'No platform fee deducted from your payouts. Non-premium payouts have a 2% fee.'},
 {i:'🤖',t:'AI Advisor',d:'Ask the AI advisor about your groups, payment patterns and reminders.'},
]

export function PremiumModal({ onClose }:{ onClose():void }) {
  const [plan,setPlan]=useState<'monthly'|'yearly'>('monthly'); const [paying,setPay]=useState(false)
  const PLANS={monthly:{price:49,unit:'month',save:null as string|null},yearly:{price:399,unit:'year',save:'Save GH₵189 vs monthly'}} as const
  if(paying) return <PaymentFlow amount={PLANS[plan].price} type="premium" purpose={`Susu Premium — ${plan}`} metadata={{plan}} onClose={()=>{setPay(false);onClose()}} onSuccess={()=>onClose()}/>
  return <Modal title="Upgrade to Premium" sub="Charged in Ghana cedis (GHS) via Paystack" onClose={onClose} width={510}>
    <div style={{background:`linear-gradient(145deg,${C.premBg},${C.card})`,border:`1px solid ${C.premBdr}`,borderRadius:15,padding:18,marginBottom:18,textAlign:'center'}}>
      <div style={{fontSize:40,marginBottom:6}} aria-hidden="true">⭐</div><div style={{fontSize:26,fontWeight:900,color:C.gold,fontFamily:FD}}>Susu Premium</div>
    </div>
    <div role="radiogroup" aria-label="Premium plan" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:9,marginBottom:20}}>
      {Object.entries(PLANS).map(([k,pl])=><button type="button" role="radio" aria-checked={plan===k} key={k} onClick={()=>setPlan(k as 'monthly'|'yearly')} style={{background:plan===k?C.premBg:C.sf,border:`2px solid ${plan===k?C.gold:C.border}`,borderRadius:12,padding:'14px 10px',textAlign:'center',cursor:'pointer',transition:'all .2s',fontFamily:'inherit'}}>
        <div style={{fontSize:24,fontWeight:900,color:plan===k?C.gold:C.text}}>GH₵{pl.price}</div>
        <div style={{fontSize:11,color:plan===k?C.gold:C.sub,fontWeight:700}}>per {pl.unit}</div>
        {pl.save&&<div style={{fontSize:10,background:C.gold,color:'#1a0800',borderRadius:4,padding:'2px 8px',marginTop:5,display:'inline-block',fontWeight:900}}>{pl.save}</div>}
      </button>)}
    </div>
    <div style={{marginBottom:22}}>{PERKS.map((pk,i)=><div key={i} style={{display:'flex',gap:11,padding:'10px 0',borderBottom:i<PERKS.length-1?`1px solid ${C.border}`:'none'}}>
      <div style={{width:34,height:34,borderRadius:9,background:C.premBg,border:`1px solid ${C.premBdr}`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:16,flexShrink:0}} aria-hidden="true">{pk.i}</div>
      <div style={{flex:1}}><div style={{fontSize:13,fontWeight:800,color:C.text}}>{pk.t}</div><div style={{fontSize:11.5,color:C.sub,marginTop:2,lineHeight:1.55}}>{pk.d}</div></div>
      <span style={{color:C.green,fontSize:15,flexShrink:0,marginTop:4}} aria-hidden="true">✓</span>
    </div>)}</div>
    <Btn style={{minHeight:48}} full v="premium" icon="⭐" onClick={()=>setPay(true)}>Upgrade — GH₵{PLANS[plan].price}/{PLANS[plan].unit}</Btn>
    <p style={{textAlign:'center',fontSize:12.5,color:C.muted,marginTop:10,lineHeight:1.6}}>One payment for the period you choose · Paid via Paystack · Does not auto-renew — nothing is charged again unless you buy it again. Not refundable once the period starts, except payment taken in error or Premium never activated.</p>
  </Modal>
}

// ── ExitModal ─────────────────────────────────────────────
export function ExitModal({ group,member,onClose }:{ group:Group;member:GroupMember;onClose():void }) {
  const {mutate:exit,isPending}=useExitMember(group.id); const [reason,setReason]=useState(''); const [confirmed,setConfirmed]=useState(false)
  const actives=group.members?.filter(m=>m.status==='active'&&!m.waitlist)?.length??0
  const roundsLeft=Math.max(0,actives-group.currentRound)
  const gross=member.hasCollected?roundsLeft*group.amount:0
  const netDebt=Math.max(0,gross-group.collateral)
  const paidIn=member.paidThisRound??0
  return <Modal title="Exit Member" sub="Review consequences carefully" onClose={onClose}>
    <div style={{background:member.hasCollected?`${C.red}08`:`${C.green}07`,border:`1px solid ${member.hasCollected?`${C.red}30`:`${C.green}25`}`,borderRadius:12,padding:15,marginBottom:16}}>
      {member.hasCollected?<>
        <div style={{fontWeight:800,fontSize:13.5,color:C.red,marginBottom:9}}>⚠ Already collected — exit records a debt</div>
        <div style={{fontSize:13,color:C.sub,lineHeight:2.1}}>
          <div>Rounds remaining: <strong style={{color:C.text}}>{roundsLeft}</strong></div>
          <div>Contributions still owed: <strong style={{color:C.text}}>{fmts(gross)}</strong></div>
          <div>Security money applied against it: <strong style={{color:C.text}}>−{fmts(group.collateral)}</strong></div>
          <div>Net debt recorded: <strong style={{color:C.red}}>{fmts(netDebt)}</strong></div>
        </div>
        <p style={{fontSize:12,color:C.sub,lineHeight:1.6,marginTop:8}}>Security money (collateral) is applied to the debt first, then the person who backs you (guarantor) is charged up to their cap. Any remainder stays as a recorded debt; any security money left over is refunded.</p>
      </>:<>
        <div style={{fontWeight:800,fontSize:13.5,color:C.green,marginBottom:9}}>✓ Exit before collecting</div>
        <div style={{fontSize:13,color:C.sub,lineHeight:2.1}}>
          <div>Paid in this round: <strong style={{color:C.text}}>{fmts(paidIn)}</strong></div>
          <div>Security money paid: <strong style={{color:C.text}}>{member.collateralPaid?fmts(group.collateral):'Not paid'}</strong></div>
        </div>
        <p style={{fontSize:12,color:C.sub,lineHeight:1.6,marginTop:8}}>Security-money remainder is refunded to your MoMo by transfer; it is recorded as pending first and only counts as paid when Paystack confirms. If it is held, the app says why.</p>
      </>}
    </div>
    <div style={{marginBottom:16}}><Lbl>Reason (optional)</Lbl><Inp value={reason} onChange={setReason} placeholder="e.g. Financial difficulty, relocation…" ariaLabel="Exit reason (optional)"/></div>
    {!confirmed?<Btn style={{minHeight:48}} full v="danger" onClick={()=>setConfirmed(true)}>{member.hasCollected?`Confirm Forfeit — ${fmts(netDebt)} net debt`:'Confirm Exit'}</Btn>:<>
      <div style={{background:`${C.red}12`,border:`1px solid ${C.red}28`,borderRadius:10,padding:'11px 14px',marginBottom:12,fontSize:13.5,color:C.red,fontWeight:700,textAlign:'center'}}>This cannot be undone. Are you sure?</div>
      <div style={{display:'flex',gap:8}}><Btn style={{minHeight:48}} v="ghost" full onClick={()=>setConfirmed(false)}>Cancel</Btn><Btn style={{minHeight:48}} v="danger" full loading={isPending} onClick={()=>{exit({memberId:member.id,reason});onClose()}}>Yes, Confirm</Btn></div>
    </>}
  </Modal>
}

// ── InviteModal ───────────────────────────────────────────
export function InviteModal({ group,onClose }:{ group:Group;onClose():void }) {
  const {mutate:invite,isPending}=useInviteMember(group.id); const [name,setName]=useState(''); const [phone,setPhone]=useState(''); const [asWait,setAsWait]=useState(false)
  const activeCount=group.members?.filter(m=>m.status==='active'&&!m.waitlist).length??0; const slotsLeft=group.maxMembers-activeCount
  return <Modal title="Invite Member" sub={`${slotsLeft>0?`${slotsLeft} slot(s) available`:'Group full — waitlist only'} · Security money: ${fmt2(group.collateral)}`} onClose={onClose}>
    <div style={{marginBottom:12}}><Lbl req>Full Name</Lbl><Inp value={name} onChange={setName} placeholder="e.g. Kofi Mensah"/></div>
    <div style={{marginBottom:16}}><Lbl>Phone (optional — Ghana number, SMS invite sent)</Lbl><Inp value={phone} onChange={setPhone} placeholder="024 000 0000" type="tel" ariaLabel="Invitee phone number" autoComplete="tel"/></div>
    {slotsLeft<=0&&<div onClick={()=>setAsWait(p=>!p)} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 13px',cursor:'pointer',minHeight:48,background:asWait?`${C.gold}08`:C.sf,border:`1.5px solid ${asWait?C.gold:C.border}`,borderRadius:11,marginBottom:14,transition:'all .2s'}}>
      <div style={{width:17,height:17,borderRadius:4,border:`2px solid ${asWait?C.gold:C.border}`,background:asWait?C.gold:'transparent',display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,flexShrink:0}}>{asWait&&'✓'}</div>
      <span style={{fontSize:12.5,color:C.sub}}>Add to <strong style={{color:C.gold}}>waitlist</strong> — covers forfeited spots</span>
    </div>}
    <div style={{background:`${C.teal}07`,border:`1px solid ${C.tealD}`,borderRadius:9,padding:'9px 12px',marginBottom:16,fontSize:12,color:C.sub,lineHeight:1.7}}>📋 New member must pay <strong style={{color:C.text}}>{fmt2(group.collateral)} security money (collateral)</strong> before Round 1. Premium is their own choice on their own account — it cannot be given by invite.</div>
    <Btn style={{minHeight:48}} full icon="→" loading={isPending} disabled={!name.trim()} onClick={()=>{const np=phone.trim()?normalizeGhanaPhone(phone):null; invite({name:name.trim(),phone:np?`${GHANA_CC}${np}`:undefined,asWaitlist:asWait});onClose()}}>
      Invite Member
    </Btn>
  </Modal>
}

// ── CreateGroupModal ──────────────────────────────────────
const EMOJIS=['🌍','💰','👨‍👩‍👧‍👦','💼','🌸','🏘','🤝','💎','🌺','⭐','🎯','🏆','🦁','🌴','💡']
export function CreateGroupModal({ onClose }:{ onClose():void }) {
  const {mutate:create,isPending}=useCreateGroup()
  const [step,setStep]=useState<1|2>(1)
  const [f,setF]=useState({name:'',emoji:'🌍',amount:'100',frequency:'monthly',maxMembers:'6',collateral:'100',lateFee:'10',graceDays:'5',earlyWithdrawalFeePercent:'1'})
  const [rules,setRules]=useState({payBeforeJoin:true,guarantorRequired:true,earlyWithdrawalAllowed:true,newMemberCollectLast:true,trustedCircle:false})
  const [accepted,setAccepted]=useState(false)
  const toggle=(k:keyof typeof rules)=>(v:boolean)=>setRules(p=>({...p,[k]:v}))
  const set=(k:string)=>(v:string)=>setF(p=>({...p,[k]:v}))
  const basicsOk=!!f.name.trim()&&Number(f.amount)>0&&Number(f.maxMembers)>=2
  const pot=Number(f.amount||0)*Math.max(0,Number(f.maxMembers||0)-1)
  return <Modal title="Create Susu Group" sub={step===1?'Step 1 of 2 — the basics':'Step 2 of 2 — more settings (defaults are fine)'} onClose={onClose} width={500}>
    {step===1&&<>
      <div style={{marginBottom:12}}><Lbl req>Group Name</Lbl><Inp value={f.name} onChange={set('name')} placeholder="e.g. Kumasi Friends Circle"/></div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:11,marginBottom:12}}>
        <div><Lbl>Each person pays (GHS) *</Lbl><Inp type="number" value={f.amount} onChange={set('amount')} placeholder="100"/></div>
        <div><Lbl>How many members *</Lbl><Inp type="number" value={f.maxMembers} onChange={set('maxMembers')} placeholder="6"/></div>
        <div><Lbl>How often</Lbl><Sel value={f.frequency} onChange={set('frequency')} options={[{v:'daily',l:'Daily'},{v:'weekly',l:'Weekly'},{v:'biweekly',l:'Bi-weekly'},{v:'monthly',l:'Monthly'}]}/></div>
      </div>
      {pot>0&&<div style={{background:`${C.teal}06`,border:`1px solid ${C.tealD}`,borderRadius:9,padding:'11px 13px',marginBottom:16,fontSize:13.5,color:C.sub,lineHeight:1.65}}>
        Each round, one member collects <strong style={{color:C.text}}>{fmt2(pot)}</strong> (before the 2% platform fee; Premium collects in full). The group starts when all {f.maxMembers} members have joined and paid their security money.
      </div>}
      {!basicsOk&&<div style={{fontSize:12.5,color:C.orange,marginBottom:10}}>Add a group name, an amount each person pays, and at least 2 members to continue.</div>}
      <Btn style={{minHeight:48}} full disabled={!basicsOk} onClick={()=>setStep(2)} icon="→">Continue — more settings</Btn>
    </>}
    {step===2&&<>
      <div style={{marginBottom:12}}>
        <Lbl>Group picture (emoji)</Lbl>
        <div style={{display:'flex',flexWrap:'wrap',gap:7}}>{EMOJIS.map(e=><button type="button" key={e} aria-label={`Choose ${e}`} aria-pressed={f.emoji===e} onClick={()=>set('emoji')(e)} style={{width:48,height:48,borderRadius:9,fontSize:20,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',background:f.emoji===e?`${C.teal}12`:C.sf,border:`2px solid ${f.emoji===e?C.teal:C.border}`,transition:'all .15s',fontFamily:'inherit'}}>{e}</button>)}</div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:11,marginBottom:12}}>
        {[{k:'collateral',l:'Security money (GHS)',ph:'100'},{k:'lateFee',l:'Late fee (GHS)',ph:'10'},{k:'graceDays',l:'Grace days before late fee',ph:'5'}].map(({k,l,ph})=><div key={k}><Lbl>{l}</Lbl><Inp type="number" value={(f as any)[k]} onChange={set(k)} placeholder={ph}/></div>)}
      </div>
      <p style={{fontSize:12.5,color:C.muted,lineHeight:1.6,marginBottom:12}}>Security money (collateral) is returned when the cycle ends clean. New members always post at least one contribution, even if you set this to 0. A 2% platform fee is deducted from payouts; Premium members pay 0%. The GH₵1.00 transfer cost is paid by the platform, never taken from members.</p>
      <div style={{marginBottom:12}}>
        <Lbl>Group rules (you set these; editable until the cycle starts)</Lbl>
        {([
          ['payBeforeJoin','Pay before join','Security money + first contribution upfront; spot activates after payment'],
          ['guarantorRequired','Person who backs early collectors','New/low-trust early collectors need an accepted guarantor'],
          ['newMemberCollectLast','New members collect last','Proven members collect first'],
          ['earlyWithdrawalAllowed','Early withdrawal allowed','Premium collector may draw paid-in money early'],
          ['trustedCircle','Trusted / family circle','Lower security-money default, backer optional, pot capped until verified+proven. ID rule still applies'],
        ] as const).map(([k,label,desc])=>(
          <label key={k} style={{display:'flex',gap:9,alignItems:'flex-start',padding:'10px',background:C.sf,border:`1px solid ${C.border}`,borderRadius:9,marginBottom:7,cursor:'pointer',minHeight:48,boxSizing:'border-box'}}>
            <input type="checkbox" checked={rules[k]} onChange={e=>toggle(k)(e.target.checked)} style={{marginTop:2,width:18,height:18}}/>
            <span style={{fontSize:13,color:C.sub,lineHeight:1.55}}><strong style={{color:C.text}}>{label}.</strong> {desc}</span>
          </label>
        ))}
        {rules.earlyWithdrawalAllowed&&<div style={{marginTop:8}}><Lbl>Early-withdrawal fee % (platform minimum 1%)</Lbl><Inp type="number" value={f.earlyWithdrawalFeePercent} onChange={set('earlyWithdrawalFeePercent')} placeholder="1"/></div>}
        <p style={{fontSize:12.5,color:C.muted,lineHeight:1.6,marginTop:8}}>Platform minimums you cannot switch off: verified ID before any payout (family included), one account per phone/ID, payout name-match, and security money of at least one contribution for new/unproven members (half in a trusted circle).</p>
      </div>
      <label style={{display:'flex',gap:9,alignItems:'flex-start',fontSize:13,color:C.sub,lineHeight:1.6,marginBottom:14,cursor:'pointer',minHeight:48}}>
        <input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} style={{marginTop:2,width:18,height:18}}/>
        <span>I accept the <a href="/rules" target="_blank" style={{color:C.teal,fontWeight:700}}>Susu Rules</a> and these group rules. Members will see them plainly before joining.</span>
      </label>
      {!accepted&&<div style={{fontSize:12.5,color:C.orange,marginBottom:10}}>Tick the acceptance box above to enable Create Group.</div>}
      <div style={{display:'flex',gap:8}}>
        <Btn style={{minHeight:48}} v="ghost" onClick={()=>setStep(1)}>← Back</Btn>
        <Btn style={{minHeight:48}} full loading={isPending} disabled={!accepted||!basicsOk} onClick={()=>{create({name:f.name.trim(),emoji:f.emoji,frequency:f.frequency,amount:Number(f.amount),maxMembers:Number(f.maxMembers),collateral:Number(f.collateral),lateFee:Number(f.lateFee),graceDays:Number(f.graceDays),earlyWithdrawalFeePercent:Math.max(1,Number(f.earlyWithdrawalFeePercent)||1),...rules,acceptedRules:true});onClose()}} icon="✓">Create Group</Btn>
      </div>
    </>}
  </Modal>
}

// ── WithdrawModal ─────────────────────────────────────────
// Early withdrawal is a transfer OUT to a saved payment method
// (POST /api/payments/withdraw), never a Paystack charge.
export function WithdrawModal({ group,collector,onClose }:{ group:Group;collector:GroupMember;onClose():void }) {
  const [amount,setAmount]=useState(''); const [note,setNote]=useState('')
  const [pmId,setPmId]=useState(''); const [err,setErr]=useState('')
  const [done,setDone]=useState<{reference:string;amount:number}|null>(null)
  const { data:methods=[] }=usePaymentMethods()
  const withdraw=useWithdrawEarly()
  const currentRound=group.rounds?.find(r=>r.roundNumber===group.currentRound)
  const actives=group.members?.filter(m=>m.status==='active'&&!m.waitlist)??[]
  const others=actives.filter(m=>m.id!==collector.id)
  const paidByOthers=others.reduce((s,m)=>s+(m.paidThisRound??0),0)
  const alreadyDrawn=collector.withdrawals?.reduce((s,w)=>s+w.amount,0)??0
  // Match the server: verified cash + late-fee pot credit − drawn.
  // Manual mark-paid money never funds a withdrawal. cashPaid /
  // lateFeePotCredit come from the group payload when present.
  const contribs=(currentRound?.contributions??[]) as any[]
  const hasCashSplit=contribs.some(c=>c.cashPaid!=null)
  const cashCollected=hasCashSplit
    ? contribs.filter(c=>!c.isExempt&&c.memberId!==collector.id).reduce((sum,c)=>sum+Number(c.cashPaid??0),0)
    : paidByOthers
  const lateFeeCredit=Number((currentRound as any)?.lateFeePotCredit??0)
  const available=withdrawAvailable({cashCollected,lateFeeCredit,alreadyDrawn})
  const totalPot=group.amount*Math.max(0,actives.length-1)
  const pay=Math.min(Number(amount)||0,available)
  useEffect(()=>{ if(!pmId&&methods.length>0){ const d=methods.find((m:PaymentMethod)=>m.isDefault); setPmId(d?.id??methods[0].id) } },[methods,pmId])

  const submit=async()=>{
    setErr('')
    if(!currentRound){ setErr('Current round not found. Refresh and try again.'); return }
    if(!pmId){ setErr('Add a payment method in your profile first — the transfer is sent there.'); return }
    if(pay<=0){ setErr('Enter an amount up to what is available.'); return }
    try{
      const res=await withdraw.mutateAsync({ groupId:group.id, roundId:currentRound.id, memberId:collector.id, amount:pay, note:note.trim()||undefined, paymentMethodId:pmId })
      setDone({ reference:res.reference, amount:res.amount })
    }catch(e:any){ setErr(e?.message||'Withdrawal failed. Please try again.') }
  }

  if(done) return <Modal title="Withdrawal Sent" onClose={onClose}>
    <div style={{textAlign:'center',padding:'10px 0'}}>
      <div style={{fontSize:40,marginBottom:12}} aria-hidden="true">💸</div>
      <div style={{fontSize:20,fontWeight:900,color:C.green,fontFamily:FD,marginBottom:8}}>{fmt2(done.amount)} transfer initiated</div>
      <p style={{fontSize:13,color:C.sub,lineHeight:1.6,marginBottom:8}}>The money is being transferred to your saved payment method. It may take a short while to arrive — this is not instant and is not a charge to you.</p>
      <p style={{fontSize:11.5,color:C.muted,marginBottom:20}}>Reference: {done.reference}</p>
      <Btn style={{minHeight:48}} full v="green" onClick={onClose}>Done</Btn>
    </div>
  </Modal>

  return <Modal title="Early Withdrawal" sub="⭐ Premium · Transfer from paid-in contributions to your saved method" onClose={onClose}>
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:9,marginBottom:14}} className="stat-grid">
      {[{l:'Full Pot',v:fmt2(totalPot),c:C.text},{l:'Available',v:fmt2(available),c:C.green},{l:'Drawn',v:fmt2(alreadyDrawn),c:C.orange}].map(s=><div key={s.l} style={{textAlign:'center',background:C.sf,borderRadius:9,padding:'9px 7px'}}><div style={{fontSize:9.5,color:C.muted,textTransform:'uppercase',letterSpacing:'.06em',marginBottom:2}}>{s.l}</div><div style={{fontSize:16,fontWeight:900,color:s.c,fontFamily:FD}}>{s.v}</div></div>)}
    </div>
    <div style={{marginBottom:14}}>
      <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:7,fontWeight:700}}>Who has paid so far</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:5}}>{others.map(m=>{const paid=m.paidThisRound??0;return <div key={m.id} style={{display:'flex',alignItems:'center',gap:5,padding:'4px 9px',borderRadius:20,background:paid>0?`${C.green}10`:C.sf,border:`1px solid ${paid>0?C.greenD:C.border}`}}><Avatar initials={(m.user?.name??'??').slice(0,2).toUpperCase()} size={18}/><span style={{fontSize:11.5,color:paid>0?C.text:C.muted}}>{m.user?.name?.split(' ')[0]??'Member'}</span><span style={{fontSize:11.5,fontWeight:700,color:paid>0?C.green:C.red}}>{paid>0?fmts(paid):'—'}</span></div>})}</div>
    </div>
    <div style={{marginBottom:14}}>
      <Lbl req>Send transfer to</Lbl>
      {methods.length===0
        ? <div style={{fontSize:12.5,color:C.orange,background:`${C.orange}10`,border:`1px solid ${C.orange}28`,borderRadius:9,padding:'9px 12px'}}>No saved payment method. Add one under Profile → Payment Methods, then come back.</div>
        : <div role="radiogroup" aria-label="Payment method">{methods.map((m:PaymentMethod)=><button type="button" role="radio" aria-checked={pmId===m.id} key={m.id} onClick={()=>setPmId(m.id)} style={{display:'flex',alignItems:'center',gap:11,width:'100%',textAlign:'left',padding:'11px 13px',marginBottom:7,cursor:'pointer',minHeight:48,background:pmId===m.id?`${C.teal}10`:C.sf,border:`2px solid ${pmId===m.id?C.teal:C.border}`,borderRadius:11,fontFamily:'inherit'}}>
            <span style={{fontSize:20}} aria-hidden="true">{m.type==='momo'?'📱':'🏦'}</span>
            <span style={{flex:1}}><span style={{display:'block',fontSize:13.5,fontWeight:700,color:C.text}}>{m.provider}</span><span style={{display:'block',fontSize:12,color:C.sub}}>{m.number}</span></span>
            {m.isDefault&&<span style={{fontSize:10,color:C.green,fontWeight:700,textTransform:'uppercase'}}>Default</span>}
          </button>)}</div>}
    </div>
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:9,marginBottom:14}}>
      <div><Lbl req>Amount (GHS)</Lbl><Inp value={amount} onChange={setAmount} placeholder={`Max ${fmt2(available)}`} type="number" ariaLabel="Withdrawal amount in GHS"/></div>
      <div><Lbl>Reason</Lbl><Inp value={note} onChange={setNote} placeholder="e.g. Urgent rent" ariaLabel="Reason (optional)"/></div>
    </div>
    {available===0&&<div style={{color:C.orange,fontSize:12.5,background:`${C.orange}10`,border:`1px solid ${C.orange}28`,borderRadius:9,padding:'9px 12px',marginBottom:14}}>No funds available yet. Wait for others to pay in first.</div>}
    {pay>0&&(()=>{ const feePct=effectiveEarlyWithdrawalFeePercent(group.earlyWithdrawalFeePercent); const fee=Math.round(pay*feePct)/100; return <div style={{fontSize:13,color:C.sub,background:C.sf,borderRadius:9,padding:'9px 12px',marginBottom:14,lineHeight:1.7}}>Withdraw: <strong style={{color:C.text}}>{fmt2(pay)}</strong>. Early-withdrawal fee ({feePct}%, platform minimum 1%): <strong style={{color:C.orange}}>{fmt2(fee)}</strong>. You receive exactly: <strong style={{color:C.green}}>{fmt2(pay-fee)}</strong> — the {fmt2(TRANSFER_FEE_GHS)} transfer cost is paid by the platform, not taken from you. After this transfer: <strong style={{color:C.text}}>{fmt2(alreadyDrawn+pay)}</strong> drawn. Remaining at round end: <strong style={{color:C.gold}}>{fmt2(Math.max(0,totalPot-alreadyDrawn-pay))}</strong></div> })()}
    {err&&<div role="alert" style={{color:C.red,fontSize:12.5,background:`${C.red}10`,border:`1px solid ${C.red}28`,borderRadius:9,padding:'9px 12px',marginBottom:14}}>{err}</div>}
    <Btn style={{minHeight:48}} full v="premium" icon="⭐" loading={withdraw.isPending} disabled={pay<=0||available===0||!pmId} onClick={submit}>{withdraw.isPending?'Sending transfer…':`Withdraw ${pay>0?fmt2(pay):'—'} Now`}</Btn>
    <p style={{textAlign:'center',fontSize:12.5,color:C.muted,marginTop:10,lineHeight:1.6}}>Only the early-withdrawal fee above is deducted — the {fmt2(TRANSFER_FEE_GHS)} transfer cost is paid by the platform. Available is verified cash paid in{lateFeeCredit>0?` plus ${fmt2(lateFeeCredit)} late-fee pot credit`:''} minus what you already drew; money marked paid outside eSusu does not count.{!hasCashSplit?' The exact verified-cash split is confirmed by the server when you submit.':''}</p>
  </Modal>
}

// ── AIAdvisor ─────────────────────────────────────────────
type ChatMsg = { role:'user'|'ai'; text:string; ts:string }
const QUICK = ['Draft a payment reminder for late members','Analyse my group health','How does trust score work?','Early withdrawal tips','Who should I be concerned about?']

export function AIAdvisor({ onClose }:{ onClose():void }) {
  const {user,groups}=useStore(); const {mutate:callAI,isPending:thinking}=useAiChat()
  const [messages,setMessages]=useState<ChatMsg[]>([]); const [input,setInput]=useState(''); const [booting]=useState(false)
  const chatRef=useRef<HTMLDivElement>(null); const inputRef=useRef<HTMLInputElement>(null)
  const ts=()=>new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
  const addMsg=useCallback((role:'user'|'ai',text:string)=>setMessages(p=>[...p,{role,text,ts:ts()}]),[])
  const ctx=useCallback(()=>({ groups:groups.map(g=>({ name:g.name,status:g.cycleStatus,currentRound:g.currentRound,amount:g.amount,atRisk:g.members?.filter(m=>m.status==='active'&&(m.user?.totalPayments??0)>0&&(m.user?.trustScore??100)<70).map(m=>m.user?.name??'Member')??[] })) }),[groups])
  useEffect(()=>{
    const init=async()=>{
      const ag=groups.find(g=>g.cycleStatus==='active'); const aR=ag?.members?.filter(m=>m.status==='active'&&(m.user?.totalPayments??0)>0&&(m.user?.trustScore??100)<70).length??0
      const me=ag?.members?.find(m=>m.userId===user?.id); const isCol=me&&me.position===ag?.currentRound
      const otr=user?.totalPayments?Math.round(((user?.onTimePayments??0)/user.totalPayments)*100):null
      addMsg('ai',`Hi ${user?.name?.split(' ')[0]??'there'}! 👋 Summary of your account (generated from your saved data, not live):\n\n**Trust Score: ${user?.totalPayments?`${user?.trustScore}/100`:'New — no payments yet'}** · On-time: **${otr===null?'—':`${otr}%`}** · Streak: **${user?.streak??0}** rounds 🔥\n\n${aR>0?`⚠️ **${aR} member(s) at risk** in ${ag?.name}. I can draft reminders.\n\n`:'✅ All members look healthy.\n\n'}${isCol?`🎯 **You're collecting Round ${ag?.currentRound}!**${user?.isPremium?' You can withdraw early now.':' Upgrade to Premium to withdraw early.'}\n\n`:''}Ask me anything about your groups.`)
    }; init()
  },[]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{ if(chatRef.current) chatRef.current.scrollTo({top:chatRef.current.scrollHeight,behavior:'smooth'}) },[messages,thinking])
  const send=(text=input)=>{
    const t=text.trim(); if(!t||thinking) return
    addMsg('user',t); setInput('')
    callAI({ messages:[...messages,{role:'user',text:t}].map(m=>({role:m.role==='ai'?'assistant':'user',content:m.text})), context:ctx() },{
      onSuccess:(res:any)=>addMsg('ai',res.data?.reply||'I had trouble responding. Please try again.'),
      onError:()=>addMsg('ai','Connection error. Please check your internet.'),
    })
    setTimeout(()=>inputRef.current?.focus(),50)
  }
  const renderText=(t:string)=>t.split(/\*\*(.*?)\*\*/g).map((p,i)=>i%2===0?<span key={i}>{p}</span>:<strong key={i} style={{color:C.text}}>{p}</strong>)
  const Dots=()=><div style={{display:'flex',gap:4,padding:'12px 14px'}}>{[0,1,2].map(i=><div key={i} style={{width:7,height:7,borderRadius:'50%',background:C.teal,animation:`pulse .9s ${i*.2}s infinite`}}/>)}</div>
  const BotAvatar=()=><div style={{width:28,height:28,borderRadius:'50%',background:`linear-gradient(135deg,${C.teal},${C.purple})`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:13,flexShrink:0}}>🤖</div>
  return <Modal title="AI Susu Advisor" sub="AI summary based on your saved group data" onClose={onClose} width={530}>
    <div style={{display:'flex',alignItems:'center',gap:11,padding:'9px 13px',background:`${C.teal}0c`,border:`1px solid ${C.tealD}`,borderRadius:12,marginBottom:15}}>
      <BotAvatar/><div style={{flex:1}}><div style={{fontSize:13,fontWeight:800,color:C.text}}>AI Advisor</div><div style={{fontSize:11,color:C.sub}}>Group analysis · Risk alerts · Payment reminders</div></div>
      <Tag c={user?.isPremium?C.gold:C.green}>{user?.isPremium?'Premium':'Active'}</Tag>
    </div>
    <div ref={chatRef} style={{height:290,overflowY:'auto',marginBottom:10,display:'flex',flexDirection:'column',gap:9,paddingRight:2}}>
      {false&&<div style={{display:'flex',gap:8,alignItems:'flex-start'}}><BotAvatar/><div style={{background:C.sf,border:`1px solid ${C.border}`,borderRadius:'4px 14px 14px 14px'}}><Dots/></div></div>}
      {messages.map((m,i)=>{const isAI=m.role==='ai';return <div key={i} style={{display:'flex',gap:8,alignItems:'flex-start',flexDirection:isAI?'row':'row-reverse'}}>
        {isAI?<BotAvatar/>:<Avatar initials={(user?.name??'ME').slice(0,2).toUpperCase()} size={28} src={user?.avatarUrl??undefined}/>}
        <div style={{background:isAI?C.sf:`${C.teal}14`,border:`1px solid ${isAI?C.border:C.tealD}`,borderRadius:isAI?'4px 14px 14px 14px':'14px 4px 14px 14px',padding:'9px 13px',maxWidth:'82%',fontSize:13,color:C.text,lineHeight:1.65,whiteSpace:'pre-line'}}>
          {renderText(m.text)}<div style={{fontSize:10,color:C.muted,marginTop:5,textAlign:isAI?'left':'right'}}>{m.ts}</div>
        </div>
      </div>})}
      {thinking&&<div style={{display:'flex',gap:8,alignItems:'flex-start'}}><BotAvatar/><div style={{background:C.sf,border:`1px solid ${C.border}`,borderRadius:'4px 14px 14px 14px'}}><Dots/></div></div>}
    </div>
    {!thinking&&<div style={{display:'flex',flexWrap:'wrap',gap:5,marginBottom:10}}>{QUICK.map(q=><div key={q} onClick={()=>send(q)} style={{padding:'4px 10px',borderRadius:20,fontSize:12.5,minHeight:48,display:'inline-flex',alignItems:'center',background:C.sf,border:`1px solid ${C.border}`,color:C.sub,cursor:'pointer',transition:'all .15s'}} onMouseEnter={e=>{const el=e.currentTarget as HTMLElement;el.style.borderColor=C.teal;el.style.color=C.teal}} onMouseLeave={e=>{const el=e.currentTarget as HTMLElement;el.style.borderColor=C.border;el.style.color=C.sub}}>{q}</div>)}</div>}
    <div style={{display:'flex',gap:8}}>
      <Inp ref={inputRef} value={input} onChange={setInput} placeholder="Ask anything about your Susu groups…" style={{flex:1}} onKeyDown={e=>e.key==='Enter'&&send()}/>
      <Btn onClick={()=>send()} disabled={!input.trim()||thinking} v="outline" style={{padding:'0 14px',minHeight:48,minWidth:48,flexShrink:0}} icon="↑"/>
    </div>
  </Modal>
}
// ── PhoneLinkModal ────────────────────────────────────────
export function PhoneLinkModal({ onClose }:{ onClose():void }) {
  const [step, setStep] = useState<'phone' | 'otp'>('phone')
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState(Array(6).fill(''))
  const [err, setErr] = useState(''); const [cd, setCd] = useState(0)
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const sendOtp = useSendOtp()
  const linkPhone = useLinkPhone()
  const national = normalizeGhanaPhone(phone)

  const handleSend = async () => {
    if (!national) { setErr('Enter a valid Ghana number, e.g. 024 000 0000'); return }
    setErr('')
    const { error } = await sendOtp.mutateAsync({ phone: national, cc: GHANA_CC })
    if (error) { setErr(String(error)); return }
    setStep('otp'); setCd(60); setOtp(Array(6).fill('')); setTimeout(() => refs.current[0]?.focus(), 120)
  }

  const handleVerify = async (digits = otp) => {
    if (!national) { setErr('Enter a valid Ghana number'); return }
    if (digits.join('').length < 6) { setErr('Enter the 6-digit code'); return }
    setErr('')
    const res = await linkPhone.mutateAsync({ phone: national, cc: GHANA_CC, code: digits.join('') })
    if (res.error) { setErr(String(res.error)); return }
    onClose()
  }

  const fillOtp = (raw: string, start = 0) => {
    const digits = raw.replace(/\D/g, '').slice(0, 6 - start)
    if (!digits) return
    const n = [...otp]
    digits.split('').forEach((d, k) => { n[start + k] = d })
    setOtp(n); setErr('')
    const next = Math.min(5, start + digits.length)
    refs.current[next]?.focus()
    if (n.every(x => x)) setTimeout(() => handleVerify(n), 80)
  }

  useEffect(() => { if (cd <= 0) return; const t = setTimeout(() => setCd(c => c - 1), 1000); return () => clearTimeout(t) }, [cd])

  const isMaintenance = process.env.NEXT_PUBLIC_PHONE_AUTH_MAINTENANCE === 'true'

  return <Modal title="Verify Phone Number" sub="Mobile Money verification required for transactions" onClose={onClose}>
    {isMaintenance ? (
      <div style={{ background: `${C.orange}10`, border: `1px solid ${C.orange}30`, borderRadius: 12, padding: 18, textAlign: 'center' }}>
        <div style={{ fontSize: 40, marginBottom: 12 }} aria-hidden="true">🛠️</div>
        <div style={{ fontSize: 16, fontWeight: 900, color: C.text, fontFamily: FD, marginBottom: 8 }}>Under Maintenance</div>
        <p style={{ fontSize: 13, color: C.sub, lineHeight: 1.6, marginBottom: 20 }}>
          Phone verification is currently unavailable. You can keep using the app with email sign-in; linking a phone will be needed before Mobile Money transactions.
        </p>
        <Btn style={{minHeight:48}} full onClick={onClose} v="ghost">Close</Btn>
      </div>
    ) : step === 'phone' ? (
      <>
        <div style={{ background: `${C.teal}08`, border: `1px solid ${C.tealD}`, borderRadius: 12, padding: 15, marginBottom: 18, display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ fontSize: 24 }} aria-hidden="true">📱</span>
          <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.5 }}>To process payouts and contributions via Mobile Money, we verify your Ghana phone number with an SMS code. Ghana numbers only for now.</div>
        </div>
        <div style={{ marginBottom: 18 }}><Lbl req>Ghana Phone Number</Lbl><Inp value={phone} onChange={setPhone} placeholder="024 000 0000" type="tel" prefix="+233" ariaLabel="Ghana phone number" autoComplete="tel" onKeyDown={e => e.key === 'Enter' && handleSend()} /></div>
        {err && <div role="alert" style={{ color: C.red, fontSize: 12, marginBottom: 14 }}>{err}</div>}
        <Btn style={{minHeight:48}} full loading={sendOtp.isPending} disabled={!phone.trim()} onClick={handleSend} icon="→">Send Verification Code</Btn>
      </>
    ) : (
      <>
        <p style={{ fontSize: 13, color: C.sub, marginBottom: 16, textAlign: 'center' }}>Enter the 6-digit code sent to <strong style={{ color: C.text }}>+233 {national}</strong></p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 18 }}>
          {otp.map((d, i) => <input key={i} ref={el => { refs.current[i] = el }} value={d} aria-label={`Code digit ${i + 1}`}
            onChange={e => fillOtp(e.target.value, i)}
            onPaste={e => { e.preventDefault(); fillOtp(e.clipboardData.getData('text'), 0) }}
            onKeyDown={e => { if (e.key === 'Backspace' && !otp[i] && i > 0) refs.current[i - 1]?.focus() }}
            autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={6} type="text" inputMode="numeric"
            style={{ width: 44, height: 50, textAlign: 'center', background: C.sf, border: `2px solid ${d ? C.teal : C.border}`, borderRadius: 10, color: C.text, fontSize: 20, fontWeight: 900, outline: 'none' }} />)}
        </div>
        {err && <div role="alert" style={{ color: C.red, fontSize: 12, textAlign: 'center', marginBottom: 14 }}>{err}</div>}
        <Btn style={{minHeight:48}} full loading={linkPhone.isPending} disabled={otp.join('').length < 6} onClick={() => handleVerify()} icon="✓">Verify &amp; Link Phone</Btn>
        <div style={{ textAlign: 'center', marginTop: 16, fontSize: 12, color: C.sub }}>
          {cd > 0 ? <span>Resend in {cd}s</span> : <button type="button" onClick={handleSend} style={{ background: 'none', border: 'none', color: C.teal, cursor: 'pointer', fontWeight: 700, fontFamily: 'inherit', fontSize: 12 }}>Resend code</button>}
        </div>
      </>
    )}
  </Modal>
}

// ── Fail-safe panel: rules, upfront, guarantor, debt ──────
import { groupsApi } from '@/lib/api'
import { groupRulesSnapshot, needsGuarantor, CURRENT_RULES_VERSION } from '@/lib/failsafe'
import type { Group as GroupT } from '@/types'

export function FailsafePanel({ group }: { group: GroupT }) {
  const { user, addToast } = useStore()
  const [busy, setBusy] = useState(false)
  const [pay, setPay] = useState<null | { type: string; amount: number; purpose: string; debtId?: string }>(null)
  const [guarantorPick, setGuarantorPick] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const me = group.members?.find(m => m.userId === user?.id)
  const actives = group.members?.filter(m => m.status === 'active' && !m.waitlist) ?? []
  const requiredVersion = Math.max(group.rulesVersion ?? CURRENT_RULES_VERSION, CURRENT_RULES_VERSION)
  const needsReaccept = !!me && (me.rulesVersionAccepted ?? 0) < requiredVersion
  const rules = groupRulesSnapshot({
    name: group.name, amount: group.amount, frequency: group.frequency,
    maxMembers: group.maxMembers, collateral: group.collateral,
    lateFee: group.lateFee, graceDays: group.graceDays,
    platformFeePercent: group.platformFeePercent,
    payBeforeJoin: group.payBeforeJoin, guarantorRequired: group.guarantorRequired,
    earlyWithdrawalAllowed: group.earlyWithdrawalAllowed,
    earlyWithdrawalFeePercent: group.earlyWithdrawalFeePercent,
    newMemberCollectLast: group.newMemberCollectLast,
    trustedCircle: group.trustedCircle, rulesVersion: group.rulesVersion,
  })
  const myGuarantor = group.guarantors?.find(g => g.memberId === me?.id && ['pending', 'accepted', 'charged'].includes(g.status))
  const requestsForMe = group.guarantors?.filter(g => g.guarantorUserId === user?.id && g.status === 'pending') ?? []
  const iNeedGuarantor = !!me && group.guarantorRequired !== false && !group.trustedCircle && !myGuarantor &&
    needsGuarantor(me.position, Math.max(actives.length, group.maxMembers), {
      trustScore: me.user?.trustScore, totalPayments: me.user?.totalPayments,
      roundsCompleted: me.user?.roundsCompleted,
    })
  const myDebts = (group.debts ?? []).filter(d => d.userId === user?.id && d.status === 'open')
    .map(d => ({ ...d, outstanding: Math.max(0, d.principal - d.seizedOffset - d.repaid) }))
    .filter(d => d.outstanding > 0)
  const isAdmin = group.createdBy === user?.id

  const run = async (fn: () => Promise<any>, okMsg: string) => {
    setBusy(true)
    try {
      const res = await fn()
      if (res?.error) throw new Error(res.error)
      addToast(okMsg, 'success')
      setTimeout(() => window.location.reload(), 600)
    } catch (e: any) { addToast(e?.message || 'Failed', 'error') }
    finally { setBusy(false) }
  }

  return (
    <div style={{ marginBottom: 16 }}>
      {needsReaccept && (
        <div role="alert" style={{ background: `${C.orange}10`, border: `1px solid ${C.orange}40`, borderRadius: 12, padding: '13px 15px', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: C.orange }}>Group rules changed (version {requiredVersion})</div>
          <ul style={{ margin: '8px 0', paddingLeft: 18, fontSize: 12.5, color: C.sub, lineHeight: 1.6 }}>
            {rules.summary.map((l, i) => <li key={i}>{l}</li>)}
          </ul>
          <Btn style={{minHeight:48}} sm loading={busy} onClick={() => run(() => groupsApi.acceptRules(group.id, requiredVersion), 'Rules accepted')}>
            I accept rules version {requiredVersion}
          </Btn>
        </div>
      )}
      {me?.status === 'pending_payment' && (
        <div style={{ background: `${C.gold}10`, border: `1px solid ${C.goldD}`, borderRadius: 12, padding: '13px 15px', marginBottom: 10, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: C.gold }}>Pay before join — spot not active yet</div>
            <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.55 }}>
              Security money {fmt2(me.collateralDue ?? group.collateral)} + first contribution {fmt2(group.amount)} upfront.
              The first contribution is held and applied to your first round.
            </div>
          </div>
          <Btn style={{minHeight:48}} sm v="gold" onClick={() => setPay({ type: 'upfront', amount: (me.collateralDue ?? group.collateral) + group.amount, purpose: `Upfront — ${group.name}` })}>
            Pay {fmt2((me.collateralDue ?? group.collateral) + group.amount)}
          </Btn>
        </div>
      )}
      {requestsForMe.map(g => {
        const collector = group.members?.find(m => m.id === g.memberId)
        return (
          <div key={g.id} style={{ background: `${C.teal}10`, border: `1px solid ${C.teal}40`, borderRadius: 12, padding: '13px 15px', marginBottom: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: C.text }}>Someone asked you to back them</div>
            <p style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.6, margin: '6px 0 10px' }}>
              Back {collector?.user?.name ?? 'a member'} up to <strong style={{ color: C.text }}>{fmts(g.capAmount)}</strong>.
              If they collect and then stop paying, you are charged up to that amount — first from your security money, then as a recorded debt.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <Btn style={{minHeight:48}} sm loading={busy} onClick={() => run(() => groupsApi.respondGuarantor(group.id, { guarantorId: g.id, accept: true }), 'Guarantee accepted')}>Accept — cover {fmt2(g.capAmount)}</Btn>
              <Btn style={{minHeight:48}} sm v="ghost" loading={busy} onClick={() => run(() => groupsApi.respondGuarantor(group.id, { guarantorId: g.id, accept: false }), 'Declined')}>Decline</Btn>
            </div>
          </div>
        )
      })}
      {iNeedGuarantor && (
        <div style={{ background: `${C.purple}10`, border: `1px solid ${C.purple}40`, borderRadius: 12, padding: '13px 15px', marginBottom: 10 }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: C.text }}>You need a person to back you to collect early</div>
          <p style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.6, margin: '6px 0 10px' }}>
            New/low-trust early collectors need a verified member to back them (guarantor). Nobody backing you means no early collection.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Sel value={guarantorPick} onChange={setGuarantorPick}
              options={[{ v: '', l: 'Choose a verified member…' },
                ...actives.filter(m => m.id !== me?.id && m.user?.verificationStatus === 'verified')
                  .map(m => ({ v: m.id, l: m.user?.name ?? 'Member' }))]} />
            <Btn style={{minHeight:48}} sm loading={busy} disabled={!guarantorPick}
              onClick={() => run(() => groupsApi.requestGuarantor(group.id, { guarantorMemberId: guarantorPick }), 'Guarantor requested')}>
              Ask them to back me
            </Btn>
          </div>
        </div>
      )}
      {myGuarantor && (
        <div style={{ fontSize: 12.5, color: C.sub, marginBottom: 10 }}>
          Person backing you: <strong style={{ color: C.text }}>{myGuarantor.status}</strong> · cover {fmt2(myGuarantor.capAmount)}
          {myGuarantor.chargedAmount > 0 ? ` · charged ${fmts(myGuarantor.chargedAmount)}` : ''}
        </div>
      )}
      {myDebts.map(d => (
        <div key={d.id} role="alert" style={{ background: `${C.red}10`, border: `1px solid ${C.red}40`, borderRadius: 12, padding: '13px 15px', marginBottom: 10, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: C.red }}>Debt outstanding: {fmt2(d.outstanding)}</div>
            <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.55 }}>{d.reason ?? 'Recorded susu debt.'} You cannot join new groups until cleared.</div>
          </div>
          <Btn style={{minHeight:48}} sm v="danger" onClick={() => setPay({ type: 'debt_repayment', amount: d.outstanding, purpose: `Debt repayment — ${group.name}`, debtId: d.id })}>
            Repay {fmt2(d.outstanding)}
          </Btn>
        </div>
      ))}
      <details style={{ background: C.sf, border: `1px solid ${C.border}`, borderRadius: 12, padding: '11px 15px', marginBottom: 10 }}>
        <summary style={{ fontSize: 13, fontWeight: 800, color: C.text, cursor: 'pointer', minHeight: 48, display: 'flex', alignItems: 'center' }}>
          Group rules (version {rules.rulesVersion}){group.trustedCircle ? ' · Trusted/family circle' : ''}
        </summary>
        <ul style={{ margin: '10px 0 4px', paddingLeft: 18, fontSize: 12.5, color: C.sub, lineHeight: 1.65 }}>
          {rules.summary.map((l, i) => <li key={i} style={{ marginBottom: 5 }}>{l}</li>)}
        </ul>
        <a href="/rules" target="_blank" style={{ color: C.teal, fontSize: 12.5, fontWeight: 700 }}>Full Susu Rules</a>
        {isAdmin && group.cycleStatus === 'filling' && (
          <div style={{ marginTop: 12 }}>
            {!editOpen
              ? <Btn style={{minHeight:48}} sm v="ghost" onClick={() => setEditOpen(true)}>Edit group rules (admin)</Btn>
              : <EditRulesForm group={group} busy={busy} run={run} />}
          </div>
        )}
        {isAdmin && group.cycleStatus !== 'filling' && (
          <p style={{ fontSize: 12, color: C.muted, marginTop: 8 }}>Rules are locked while the cycle is running.</p>
        )}
      </details>
      {pay && me && (
        <PaymentFlow amount={pay.amount} type={pay.type} purpose={pay.purpose}
          groupId={group.id} memberId={me.id} debtId={pay.debtId}
          onClose={() => setPay(null)} onSuccess={() => { setPay(null); setTimeout(() => window.location.reload(), 800) }} />
      )}
    </div>
  )
}

function EditRulesForm({ group, busy, run }: { group: GroupT; busy: boolean; run: (fn: () => Promise<any>, msg: string) => Promise<void> }) {
  const [f, setF] = useState({
    amount: String(group.amount), maxMembers: String(group.maxMembers),
    collateral: String(group.collateral), lateFee: String(group.lateFee),
    graceDays: String(group.graceDays),
    earlyWithdrawalFeePercent: String(Math.max(1,group.earlyWithdrawalFeePercent ?? 1)),
  })
  const [t, setT] = useState({
    payBeforeJoin: !!group.payBeforeJoin, guarantorRequired: group.guarantorRequired !== false,
    earlyWithdrawalAllowed: group.earlyWithdrawalAllowed !== false,
    newMemberCollectLast: group.newMemberCollectLast !== false,
    trustedCircle: !!group.trustedCircle,
  })
  const set = (k: string) => (v: string) => setF(p => ({ ...p, [k]: v }))
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9, marginBottom: 10 }}>
        {([['amount', 'Contribution (GHS)'], ['maxMembers', 'Max members'], ['collateral', 'Security money (GHS)'],
           ['lateFee', 'Late fee (GHS)'], ['graceDays', 'Grace days'], ['earlyWithdrawalFeePercent', 'Early-withdrawal fee %']] as const)
          .map(([k, l]) => <div key={k}><Lbl>{l}</Lbl><Inp type="number" value={(f as any)[k]} onChange={set(k)} /></div>)}
      </div>
      {([['payBeforeJoin', 'Pay before join'], ['guarantorRequired', 'Guarantor for early collectors'],
         ['newMemberCollectLast', 'New members collect last'], ['earlyWithdrawalAllowed', 'Early withdrawal allowed'],
         ['trustedCircle', 'Trusted / family circle']] as const).map(([k, l]) => (
        <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: C.sub, marginBottom: 7, cursor: 'pointer' }}>
          <input type="checkbox" checked={t[k]} onChange={e => setT(p => ({ ...p, [k]: e.target.checked }))} style={{ width: 15, height: 15 }} /> {l}
        </label>
      ))}
      <p style={{ fontSize: 11.5, color: C.muted, lineHeight: 1.6 }}>
        Saving creates a new rules version — every member must re-accept. Platform minimums (verified ID before payout,
        one account per phone/ID, payout name-match, new-member collateral floor) cannot be switched off.
      </p>
      <Btn style={{minHeight:48}} sm loading={busy} onClick={() => run(() => groupsApi.editRules(group.id, {
        amount: Number(f.amount), maxMembers: Number(f.maxMembers),
        collateral: Number(f.collateral), lateFee: Number(f.lateFee),
        graceDays: Number(f.graceDays), earlyWithdrawalFeePercent: Math.max(1, Number(f.earlyWithdrawalFeePercent) || 1),
        ...t,
      }), 'Rules updated — members must re-accept')}>Save new rules version</Btn>
    </div>
  )
}
