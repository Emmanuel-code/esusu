'use client'
// All group modals + AIAdvisor in one file

import { useState, useEffect, useRef, useCallback } from 'react'
import { Modal, Btn, Inp, Sel, Lbl, Avatar, Bar, Tag } from '@/components/ui'
import { PaymentFlow } from '@/components/payments/PaymentFlow'
import { useCreateGroup, useInviteMember, useExitMember, useAiChat, useSendOtp, useLinkPhone, useWithdrawEarly, usePaymentMethods, normalizeGhanaPhone, GHANA_CC } from '@/hooks'
import { useStore } from '@/store'
import type { Group, GroupMember, PaymentMethod } from '@/types'

const C = { teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',goldD:'#3d2800',green:'#22d17a',greenD:'#052e1a',red:'#ff4d6d',orange:'#ff8c42',purple:'#a78bfa',text:'#e8ecff',sub:'#7a8aaa',muted:'#94a8cc',sf:'#0c0f1c',card:'#111827',border:'#1e2a3a',premBg:'#1a1000',premBdr:'rgba(245,166,35,.22)' }
const FD = "'Playfair Display',Georgia,serif"
const fmts = (n:number) => `GHS ${Number(n).toLocaleString('en-GH',{maximumFractionDigits:0})}`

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
    <Btn full v="premium" icon="⭐" onClick={()=>setPay(true)}>Upgrade — GH₵{PLANS[plan].price}/{PLANS[plan].unit}</Btn>
    <p style={{textAlign:'center',fontSize:11.5,color:C.muted,marginTop:10}}>One payment for the period you choose · Paid via Paystack</p>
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
          <div>Collateral applied against it: <strong style={{color:C.text}}>−{fmts(group.collateral)}</strong></div>
          <div>Net debt recorded: <strong style={{color:C.red}}>{fmts(netDebt)}</strong></div>
        </div>
        <p style={{fontSize:12,color:C.sub,lineHeight:1.6,marginTop:8}}>The collateral is not returned. The net debt stays on record and must still be settled with the group.</p>
      </>:<>
        <div style={{fontWeight:800,fontSize:13.5,color:C.green,marginBottom:9}}>✓ Exit before collecting</div>
        <div style={{fontSize:13,color:C.sub,lineHeight:2.1}}>
          <div>Paid in this round: <strong style={{color:C.text}}>{fmts(paidIn)}</strong></div>
          <div>Collateral paid: <strong style={{color:C.text}}>{member.collateralPaid?fmts(group.collateral):'Not paid'}</strong></div>
        </div>
        <p style={{fontSize:12,color:C.sub,lineHeight:1.6,marginTop:8}}>Any refund due is recorded as refund-pending and processed manually — it is <strong style={{color:C.text}}>not sent instantly</strong> when you confirm this exit.</p>
      </>}
    </div>
    <div style={{marginBottom:16}}><Lbl>Reason (optional)</Lbl><Inp value={reason} onChange={setReason} placeholder="e.g. Financial difficulty, relocation…" ariaLabel="Exit reason (optional)"/></div>
    {!confirmed?<Btn full v="danger" onClick={()=>setConfirmed(true)}>{member.hasCollected?`Confirm Forfeit — ${fmts(netDebt)} net debt`:'Confirm Exit'}</Btn>:<>
      <div style={{background:`${C.red}12`,border:`1px solid ${C.red}28`,borderRadius:10,padding:'11px 14px',marginBottom:12,fontSize:13.5,color:C.red,fontWeight:700,textAlign:'center'}}>This cannot be undone. Are you sure?</div>
      <div style={{display:'flex',gap:8}}><Btn v="ghost" full onClick={()=>setConfirmed(false)}>Cancel</Btn><Btn v="danger" full loading={isPending} onClick={()=>{exit({memberId:member.id,reason});onClose()}}>Yes, Confirm</Btn></div>
    </>}
  </Modal>
}

// ── InviteModal ───────────────────────────────────────────
export function InviteModal({ group,onClose }:{ group:Group;onClose():void }) {
  const {mutate:invite,isPending}=useInviteMember(group.id); const [name,setName]=useState(''); const [phone,setPhone]=useState(''); const [isPrem,setIsPrem]=useState(false); const [asWait,setAsWait]=useState(false)
  const activeCount=group.members?.filter(m=>m.status==='active'&&!m.waitlist).length??0; const slotsLeft=group.maxMembers-activeCount
  return <Modal title="Invite Member" sub={`${slotsLeft>0?`${slotsLeft} slot(s) available`:'Group full — waitlist only'} · Collateral: ${fmts(group.collateral)}`} onClose={onClose}>
    <div style={{marginBottom:12}}><Lbl req>Full Name</Lbl><Inp value={name} onChange={setName} placeholder="e.g. Kofi Mensah"/></div>
    <div style={{marginBottom:16}}><Lbl>Phone (optional — Ghana number, SMS invite sent)</Lbl><Inp value={phone} onChange={setPhone} placeholder="024 000 0000" type="tel" ariaLabel="Invitee phone number" autoComplete="tel"/></div>
    <div onClick={()=>setIsPrem(p=>!p)} style={{display:'flex',alignItems:'flex-start',gap:11,padding:13,cursor:'pointer',background:isPrem?C.premBg:C.sf,border:`1.5px solid ${isPrem?C.gold:C.border}`,borderRadius:11,marginBottom:9,transition:'all .2s'}}>
      <div style={{width:19,height:19,borderRadius:5,border:`2px solid ${isPrem?C.gold:C.border}`,background:isPrem?C.gold:'transparent',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,flexShrink:0,marginTop:1}}>{isPrem&&'✓'}</div>
      <div><div style={{fontSize:13,fontWeight:800,color:isPrem?C.gold:C.text}}>⭐ Invite as Premium Member</div><div style={{fontSize:11.5,color:C.sub,marginTop:2}}>Can withdraw early during their collection round.</div></div>
    </div>
    {slotsLeft<=0&&<div onClick={()=>setAsWait(p=>!p)} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 13px',cursor:'pointer',background:asWait?`${C.gold}08`:C.sf,border:`1.5px solid ${asWait?C.gold:C.border}`,borderRadius:11,marginBottom:14,transition:'all .2s'}}>
      <div style={{width:17,height:17,borderRadius:4,border:`2px solid ${asWait?C.gold:C.border}`,background:asWait?C.gold:'transparent',display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,flexShrink:0}}>{asWait&&'✓'}</div>
      <span style={{fontSize:12.5,color:C.sub}}>Add to <strong style={{color:C.gold}}>waitlist</strong> — covers forfeited spots</span>
    </div>}
    <div style={{background:`${C.teal}07`,border:`1px solid ${C.tealD}`,borderRadius:9,padding:'9px 12px',marginBottom:16,fontSize:12,color:C.sub,lineHeight:1.7}}>📋 New member must pay <strong style={{color:C.text}}>{fmts(group.collateral)} collateral</strong> before Round 1.</div>
    <Btn full v={isPrem?'premium':'primary'} icon={isPrem?'⭐':'→'} loading={isPending} disabled={!name.trim()} onClick={()=>{const np=phone.trim()?normalizeGhanaPhone(phone):null; invite({name:name.trim(),phone:np?`${GHANA_CC}${np}`:undefined,isPremium:isPrem,asWaitlist:asWait});onClose()}}>
      {isPrem?'Invite as Premium':'Invite Member'}
    </Btn>
  </Modal>
}

// ── CreateGroupModal ──────────────────────────────────────
const EMOJIS=['🌍','💰','👨‍👩‍👧‍👦','💼','🌸','🏘','🤝','💎','🌺','⭐','🎯','🏆','🦁','🌴','💡']
export function CreateGroupModal({ onClose }:{ onClose():void }) {
  const {mutate:create,isPending}=useCreateGroup()
  const [f,setF]=useState({name:'',emoji:'🌍',amount:'100',frequency:'monthly',maxMembers:'6',collateral:'50',lateFee:'10',graceDays:'5'})
  const set=(k:string)=>(v:string)=>setF(p=>({...p,[k]:v}))
  return <Modal title="Create Susu Group" sub="Cycle starts automatically when all slots fill" onClose={onClose} width={500}>
    <div style={{marginBottom:12}}><Lbl req>Group Name</Lbl><Inp value={f.name} onChange={set('name')} placeholder="e.g. Kumasi Friends Circle"/></div>
    <div style={{marginBottom:12}}>
      <Lbl>Emoji</Lbl>
      <div style={{display:'flex',flexWrap:'wrap',gap:7}}>{EMOJIS.map(e=><div key={e} onClick={()=>set('emoji')(e)} style={{width:38,height:38,borderRadius:9,fontSize:20,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',background:f.emoji===e?`${C.teal}12`:C.sf,border:`2px solid ${f.emoji===e?C.teal:C.border}`,transition:'all .15s'}}>{e}</div>)}</div>
    </div>
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:11,marginBottom:12}}>
      {[{k:'maxMembers',l:'Max Members *',ph:'6'},{k:'amount',l:'Contribution (GHS) *',ph:'100'},{k:'collateral',l:'Collateral (GHS)',ph:'50'},{k:'lateFee',l:'Late Fee (GHS)',ph:'10'},{k:'graceDays',l:'Grace Period (days)',ph:'5'}].map(({k,l,ph})=><div key={k}><Lbl>{l}</Lbl><Inp type="number" value={(f as any)[k]} onChange={set(k)} placeholder={ph}/></div>)}
      <div><Lbl>Frequency</Lbl><Sel value={f.frequency} onChange={set('frequency')} options={[{v:'daily',l:'Daily'},{v:'weekly',l:'Weekly'},{v:'biweekly',l:'Bi-weekly'},{v:'monthly',l:'Monthly'}]}/></div>
    </div>
    <div style={{background:`${C.teal}06`,border:`1px solid ${C.tealD}`,borderRadius:9,padding:'9px 12px',marginBottom:16,fontSize:11.5,color:C.sub,lineHeight:1.7}}>
      <div style={{color:C.text,fontWeight:700,marginBottom:3}}>ℹ️ Platform Commission: 2.0%</div>
      A small commission is deducted from payouts to cover platform costs. <strong style={{color:C.gold}}>Premium members enjoy 0% payout fees.</strong>
    </div>
    <div style={{background:`${C.card}`,border:`1px solid ${C.border}`,borderRadius:9,padding:'9px 12px',marginBottom:16,fontSize:11.5,color:C.sub,lineHeight:1.7}}>🔒 <strong style={{color:C.text}}>Auto-Start:</strong> Once all {f.maxMembers||'?'} slots fill and collateral is confirmed, the cycle begins automatically.</div>
    <Btn full loading={isPending} disabled={!f.name.trim()||!Number(f.amount)||!Number(f.maxMembers)} onClick={()=>{create({name:f.name.trim(),emoji:f.emoji,frequency:f.frequency,amount:Number(f.amount),maxMembers:Number(f.maxMembers),collateral:Number(f.collateral),lateFee:Number(f.lateFee),graceDays:Number(f.graceDays)});onClose()}} icon="✓">Create Group</Btn>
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
  const available=Math.max(0,paidByOthers-alreadyDrawn)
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
      <div style={{fontSize:20,fontWeight:900,color:C.green,fontFamily:FD,marginBottom:8}}>{fmts(done.amount)} transfer initiated</div>
      <p style={{fontSize:13,color:C.sub,lineHeight:1.6,marginBottom:8}}>The money is being transferred to your saved payment method. It may take a short while to arrive — this is not instant and is not a charge to you.</p>
      <p style={{fontSize:11.5,color:C.muted,marginBottom:20}}>Reference: {done.reference}</p>
      <Btn full v="green" onClick={onClose}>Done</Btn>
    </div>
  </Modal>

  return <Modal title="Early Withdrawal" sub="⭐ Premium · Transfer from paid-in contributions to your saved method" onClose={onClose}>
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:9,marginBottom:14}} className="stat-grid">
      {[{l:'Full Pot',v:fmts(totalPot),c:C.text},{l:'Available',v:fmts(available),c:C.green},{l:'Drawn',v:fmts(alreadyDrawn),c:C.orange}].map(s=><div key={s.l} style={{textAlign:'center',background:C.sf,borderRadius:9,padding:'9px 7px'}}><div style={{fontSize:9.5,color:C.muted,textTransform:'uppercase',letterSpacing:'.06em',marginBottom:2}}>{s.l}</div><div style={{fontSize:16,fontWeight:900,color:s.c,fontFamily:FD}}>{s.v}</div></div>)}
    </div>
    <div style={{marginBottom:14}}>
      <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:7,fontWeight:700}}>Who has paid so far</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:5}}>{others.map(m=>{const paid=m.paidThisRound??0;return <div key={m.id} style={{display:'flex',alignItems:'center',gap:5,padding:'4px 9px',borderRadius:20,background:paid>0?`${C.green}10`:C.sf,border:`1px solid ${paid>0?C.greenD:C.border}`}}><Avatar initials={(m.user?.name??'??').slice(0,2).toUpperCase()} size={18}/><span style={{fontSize:11.5,color:paid>0?C.text:C.muted}}>{m.user?.name?.split(' ')[0]??'Member'}</span><span style={{fontSize:11.5,fontWeight:700,color:paid>0?C.green:C.red}}>{paid>0?fmts(paid):'—'}</span></div>})}</div>
    </div>
    <div style={{marginBottom:14}}>
      <Lbl req>Send transfer to</Lbl>
      {methods.length===0
        ? <div style={{fontSize:12.5,color:C.orange,background:`${C.orange}10`,border:`1px solid ${C.orange}28`,borderRadius:9,padding:'9px 12px'}}>No saved payment method. Add one under Profile → Payment Methods, then come back.</div>
        : <div role="radiogroup" aria-label="Payment method">{methods.map((m:PaymentMethod)=><button type="button" role="radio" aria-checked={pmId===m.id} key={m.id} onClick={()=>setPmId(m.id)} style={{display:'flex',alignItems:'center',gap:11,width:'100%',textAlign:'left',padding:'11px 13px',marginBottom:7,cursor:'pointer',background:pmId===m.id?`${C.teal}10`:C.sf,border:`2px solid ${pmId===m.id?C.teal:C.border}`,borderRadius:11,fontFamily:'inherit'}}>
            <span style={{fontSize:20}} aria-hidden="true">{m.type==='momo'?'📱':'🏦'}</span>
            <span style={{flex:1}}><span style={{display:'block',fontSize:13.5,fontWeight:700,color:C.text}}>{m.provider}</span><span style={{display:'block',fontSize:12,color:C.sub}}>{m.number}</span></span>
            {m.isDefault&&<span style={{fontSize:10,color:C.green,fontWeight:700,textTransform:'uppercase'}}>Default</span>}
          </button>)}</div>}
    </div>
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:9,marginBottom:14}}>
      <div><Lbl req>Amount (GHS)</Lbl><Inp value={amount} onChange={setAmount} placeholder={`Max ${fmts(available)}`} type="number" ariaLabel="Withdrawal amount in GHS"/></div>
      <div><Lbl>Reason</Lbl><Inp value={note} onChange={setNote} placeholder="e.g. Urgent rent" ariaLabel="Reason (optional)"/></div>
    </div>
    {available===0&&<div style={{color:C.orange,fontSize:12.5,background:`${C.orange}10`,border:`1px solid ${C.orange}28`,borderRadius:9,padding:'9px 12px',marginBottom:14}}>No funds available yet. Wait for others to pay in first.</div>}
    {pay>0&&<div style={{fontSize:12.5,color:C.sub,background:C.sf,borderRadius:9,padding:'9px 12px',marginBottom:14,lineHeight:1.7}}>After this transfer: <strong style={{color:C.text}}>{fmts(alreadyDrawn+pay)}</strong> drawn. Remaining at round end: <strong style={{color:C.gold}}>{fmts(Math.max(0,totalPot-alreadyDrawn-pay))}</strong></div>}
    {err&&<div role="alert" style={{color:C.red,fontSize:12.5,background:`${C.red}10`,border:`1px solid ${C.red}28`,borderRadius:9,padding:'9px 12px',marginBottom:14}}>{err}</div>}
    <Btn full v="premium" icon="⭐" loading={withdraw.isPending} disabled={pay<=0||available===0||!pmId} onClick={submit}>{withdraw.isPending?'Sending transfer…':`Withdraw ${pay>0?fmts(pay):'—'} Now`}</Btn>
    <p style={{textAlign:'center',fontSize:11.5,color:C.muted,marginTop:10}}>This sends money to you — you will not be charged.</p>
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
    {!thinking&&<div style={{display:'flex',flexWrap:'wrap',gap:5,marginBottom:10}}>{QUICK.map(q=><div key={q} onClick={()=>send(q)} style={{padding:'4px 10px',borderRadius:20,fontSize:11.5,background:C.sf,border:`1px solid ${C.border}`,color:C.sub,cursor:'pointer',transition:'all .15s'}} onMouseEnter={e=>{const el=e.currentTarget as HTMLElement;el.style.borderColor=C.teal;el.style.color=C.teal}} onMouseLeave={e=>{const el=e.currentTarget as HTMLElement;el.style.borderColor=C.border;el.style.color=C.sub}}>{q}</div>)}</div>}
    <div style={{display:'flex',gap:8}}>
      <Inp ref={inputRef} value={input} onChange={setInput} placeholder="Ask anything about your Susu groups…" style={{flex:1}} onKeyDown={e=>e.key==='Enter'&&send()}/>
      <Btn onClick={()=>send()} disabled={!input.trim()||thinking} sm v="outline" style={{padding:'0 14px',height:42,flexShrink:0}} icon="↑"/>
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
        <Btn full onClick={onClose} v="ghost">Close</Btn>
      </div>
    ) : step === 'phone' ? (
      <>
        <div style={{ background: `${C.teal}08`, border: `1px solid ${C.tealD}`, borderRadius: 12, padding: 15, marginBottom: 18, display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ fontSize: 24 }} aria-hidden="true">📱</span>
          <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.5 }}>To process payouts and contributions via Mobile Money, we verify your Ghana phone number with an SMS code. Ghana numbers only for now.</div>
        </div>
        <div style={{ marginBottom: 18 }}><Lbl req>Ghana Phone Number</Lbl><Inp value={phone} onChange={setPhone} placeholder="024 000 0000" type="tel" prefix="+233" ariaLabel="Ghana phone number" autoComplete="tel" onKeyDown={e => e.key === 'Enter' && handleSend()} /></div>
        {err && <div role="alert" style={{ color: C.red, fontSize: 12, marginBottom: 14 }}>{err}</div>}
        <Btn full loading={sendOtp.isPending} disabled={!phone.trim()} onClick={handleSend} icon="→">Send Verification Code</Btn>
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
        <Btn full loading={linkPhone.isPending} disabled={otp.join('').length < 6} onClick={() => handleVerify()} icon="✓">Verify &amp; Link Phone</Btn>
        <div style={{ textAlign: 'center', marginTop: 16, fontSize: 12, color: C.sub }}>
          {cd > 0 ? <span>Resend in {cd}s</span> : <button type="button" onClick={handleSend} style={{ background: 'none', border: 'none', color: C.teal, cursor: 'pointer', fontWeight: 700, fontFamily: 'inherit', fontSize: 12 }}>Resend code</button>}
        </div>
      </>
    )}
  </Modal>
}
