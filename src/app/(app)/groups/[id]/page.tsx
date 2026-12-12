'use client'
import { useState } from 'react'
import { useParams } from 'next/navigation'
import { useGroup, useGroupRealtime, useTransactionRealtime, useMarkPaid, useCompleteRound, usePromoteWaitlist } from '@/hooks'
import { useStore } from '@/store'
import { Avatar, Bar, Tag, Btn, Spin, Divr, Skeleton, Modal } from '@/components/ui'
import { PaymentFlow } from '@/components/payments/PaymentFlow'
import { PremiumModal, WithdrawModal, ExitModal, InviteModal, PhoneLinkModal, FailsafePanel } from '@/components/groups'
import type { GroupMember } from '@/types'
import { commissionOnRemainingCash, effectivePlatformFeePercent, lateFeeOutstanding, TRANSFER_FEE_GHS } from '@/lib/failsafe'
import { post } from '@/lib/api'

import { motion, AnimatePresence } from 'framer-motion'

const C={teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',goldD:'#3d2800',green:'#22d17a',greenD:'#052e1a',red:'#ff4d6d',redD:'#3d0010',orange:'#ff8c42',blue:'#4d9fff',purple:'#a78bfa',text:'#e8ecff',sub:'#7a8aaa',muted:'#94a8cc',card:'#111827',border:'#1e2a3a',borderHi:'#2a3a52',sf:'#0c0f1c',premBg:'#1a1000',premBdr:'rgba(245,166,35,.22)'}
const FD="'Playfair Display',Georgia,serif";const FM="'JetBrains Mono',monospace"
const fmts=(n:number)=>`GHS ${Number(n).toLocaleString('en-GH',{maximumFractionDigits:0})}`
const fmt2=(n:number)=>`GH₵${Number(n).toFixed(2)}`
const tCol=(s:number)=>s>=85?C.green:s>=65?C.gold:C.red
const tLbl=(s:number)=>s>=85?'Trusted':s>=65?'Fair':'At Risk'
const LOG_I:Record<string,string>={start:'🚀',payout:'💰',premium:'⭐',contribution:'💳',info:'ℹ',forfeit:'⚠',join:'👋',exit:'🚪',waitlist:'🔄',late_fee:'⏰',withdrawal:'💸'}
const LOG_C:Record<string,string>={start:C.green,payout:C.gold,premium:C.purple,contribution:C.teal,info:C.blue,forfeit:C.red,join:C.green,exit:C.red,waitlist:C.gold,late_fee:C.orange,withdrawal:C.orange}

const vIn: any = {
  off: { opacity: 0, y: 12 },
  on: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } }
}

const vCont: any = {
  off: { opacity: 0 },
  on: { opacity: 1, transition: { staggerChildren: 0.08 } }
}

type MS = null | 'invite' | 'premium' | 'complete' | 'collateral' | 'latefee' | { t: 'pay'; m: GroupMember } | { t: 'wd'; m: GroupMember } | { t: 'exit'; m: GroupMember } | 'link-phone'

export default function GroupPage() {
  const {id}=useParams() as {id:string}; const {user, addToast}=useStore()
  const {data:group,isLoading}=useGroup(id); const [tab,setTab]=useState<'members'|'payouts'|'activity'>('members'); const [modal,setModal]=useState<MS>(null)
  const [confirmShortfall,setConfirmShortfall]=useState(false); const [completingShortfall,setCompletingShortfall]=useState(false); const [completeErr,setCompleteErr]=useState('')
  const {mutate:markPaid}=useMarkPaid(id); const {mutate:completeRound,isPending:completing}=useCompleteRound(id); const {mutate:promote}=usePromoteWaitlist(id)
  useGroupRealtime(id); useTransactionRealtime(id)

  if(isLoading) return <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:300}}><Spin size={42}/></div>
  if(!group) return <div style={{textAlign:'center',padding:40,color:C.sub}}>Group not found</div>

  const me=group.members?.find(m=>m.userId===user?.id); const actives=group.members?.filter(m=>m.status==='active'&&!m.waitlist)??[]
  const collector=actives.find(m=>m.position===group.currentRound); const isCol=collector?.userId===user?.id; const isAdmin=group.createdBy===user?.id
  const totalPot=group.amount*Math.max(0,actives.length-1); const totalIn=actives.reduce((s,m)=>s+(m.paidThisRound??0),0)
  const paidFull=actives.filter(m=>m.id!==collector?.id&&(m.paidThisRound??0)>=group.amount).length
  const withdrawn=collector?.withdrawals?.reduce((s,w)=>s+w.amount,0)??0
  const currentRound=group.rounds?.find(r=>r.roundNumber===group.currentRound)
  const myContrib=currentRound?.contributions?.find(c=>c.memberId===me?.id)
  const lateFeeDue=Number(myContrib?.lateFeeApplied??0)
  const collateralDue=!!me&&!me.collateralPaid&&(me.collateralDue??group.collateral)>0&&group.cycleStatus==='filling'
  const feePct=effectivePlatformFeePercent(group.platformFeePercent)
  const myNetPot=user?.isPremium?totalPot:Math.round((totalPot-totalPot*feePct/100)*100)/100
  const myDue=me&&!isCol?Math.max(0,group.amount-(me.paidThisRound??0)):0
  const lateFeeOutstandingAmt=lateFeeOutstanding(lateFeeDue,Number((myContrib as any)?.lateFeePaid??0))
  // Complete-round figures, matching the server: verified cash +
  // late-fee pot credit fund the payout; manual marks never do.
  const contribs=(currentRound?.contributions??[]) as any[]
  const hasCashSplit=contribs.some(c=>c.cashPaid!=null)
  const cashCollected=hasCashSplit?contribs.filter(c=>!c.isExempt).reduce((sum,c)=>sum+Number(c.cashPaid??0),0):totalIn
  const manualCollected=hasCashSplit?contribs.filter(c=>!c.isExempt).reduce((sum,c)=>sum+Number(c.manualPaid??0),0):0
  const lateFeeCredit=Number((currentRound as any)?.lateFeePotCredit??0)
  const cashWithCredit=Math.round((cashCollected+lateFeeCredit)*100)/100
  const commission=commissionOnRemainingCash({cashCollected:cashWithCredit,alreadyWithdrawn:withdrawn,feePercent:feePct,premium:!!collector?.isPremium})
  const netToCollector=Math.round((cashWithCredit-withdrawn-commission)*100)/100
  const isShortPot=cashWithCredit<totalPot
  const ini=(name?:string|null)=>(name??'??').slice(0,2).toUpperCase()

  const openAction = (type: MS) => {
    if (!user?.phone) return setModal('link-phone')
    setModal(type)
  }

  return (
    <motion.div 
      initial="off" animate="on" variants={vCont}
      style={{padding:'20px 18px',maxWidth:900,margin:'0 auto'}}
    >
      <motion.div variants={vIn} style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:22,flexWrap:'wrap',gap:10}}>
        <div style={{display:'flex',alignItems:'center',gap:11}}><span style={{fontSize:28,lineHeight:1}}>{group.emoji}</span><div><h1 style={{fontSize:22,fontWeight:900,color:C.text,fontFamily:FD,letterSpacing:'-.02em',margin:0}}>{group.name}</h1><div style={{fontSize:12,color:C.sub}}>{group.frequency} · {fmts(group.amount)}/round · {actives.length}/{group.maxMembers}</div></div></div>
        <div style={{display:'flex',gap:7,flexWrap:'wrap'}}>
          {group.cycleStatus==='filling'&&isAdmin&&<Btn style={{minHeight:48}} sm onClick={()=>setModal('invite')} icon="+">Invite</Btn>}
          {group.cycleStatus==='active'&&isAdmin&&currentRound&&<Btn style={{minHeight:48}} sm v="ghost" loading={completing} onClick={()=>setModal('complete')}>Complete Round →</Btn>}
        </div>
      </motion.div>

      {me&&group.cycleStatus==='active'&&<motion.div variants={vIn} style={{background:C.card,border:`1px solid ${C.tealD}`,borderRadius:14,padding:'16px 18px',marginBottom:16}}>
        <div style={{fontSize:20,fontWeight:900,color:C.text,fontFamily:FD,lineHeight:1.35}}>
          {isCol?`You collect this round (Round ${group.currentRound}) · ${fmt2(myNetPot)}`
            :me.position<group.currentRound?`You collected in Round ${me.position} · keep paying ${fmt2(group.amount)} each round`
            :`You collect in Round ${me.position} · ${fmt2(myNetPot)}`}
        </div>
        <div style={{fontSize:13,color:C.sub,marginTop:4,lineHeight:1.6}}>
          {isCol?(user?.isPremium?`${fmt2(cashWithCredit)} verified cash paid in so far. Withdraw early or wait for the full pot.`:'Upgrade to Premium to withdraw early, or wait for the full pot at round end.')
            :myDue>0?`${fmt2(myDue)} due for Round ${group.currentRound}${collector?` — ${collector.user?.name??'the collector'} collects this round`:''}.`
            :`You have paid Round ${group.currentRound} in full ✓${collector?` — ${collector.user?.name??'the collector'} collects this round`:''}.`}
          {!user?.isPremium&&!isCol&&me.position>=group.currentRound?` Net of the ${feePct}% platform fee; Premium collects ${fmt2(totalPot)}.` :''}
        </div>
        {myDue>0&&me&&<div style={{marginTop:12}}><Btn style={{minHeight:52}} full v="gold" onClick={()=>openAction({t:'pay',m:me})} icon="💳">Pay {fmt2(myDue)} now</Btn></div>}
        {isCol&&user?.isPremium&&collector&&<div style={{marginTop:12}}><Btn style={{minHeight:52}} full v="premium" icon="⭐" onClick={()=>openAction({t:'wd',m:collector})}>Withdraw early</Btn></div>}
        {isCol&&!user?.isPremium&&<div style={{marginTop:12}}><Btn style={{minHeight:52}} full v="premium" onClick={()=>setModal('premium')}>Upgrade to Premium ⭐</Btn></div>}
      </motion.div>}
      {group.cycleStatus==='filling'&&<motion.div variants={vIn} style={{background:`${C.teal}0c`,border:`1px solid ${C.tealD}`,borderRadius:13,padding:'15px 18px',marginBottom:18,display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
        <span style={{fontSize:28}}>⏳</span>
        <div style={{flex:1}}>
          <div style={{fontSize:14,fontWeight:800,color:C.text,marginBottom:5}}>Waiting for members — {group.members?.length??0}/{group.maxMembers}</div>
          <Bar val={group.members?.length??0} max={group.maxMembers} color={C.teal} h={7}/>
          <div style={{fontSize:11.5,color:C.muted,marginTop:4}}>Invite code: <span style={{fontFamily:FM,color:C.teal,fontWeight:700}}>{group.inviteCode}</span></div>
        </div>
        <Btn style={{minHeight:48}} sm v="outline" onClick={()=>{
          navigator.clipboard.writeText(`${window.location.origin}/join/${group.inviteCode}`);
          addToast('Invite link copied!', 'info');
        }}>Copy Share Link</Btn>
      </motion.div>}

      {collateralDue&&<motion.div variants={vIn} style={{background:`${C.gold}10`,border:`1px solid ${C.goldD}`,borderRadius:13,padding:'15px 18px',marginBottom:18,display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
        <span style={{fontSize:28}} aria-hidden="true">🔐</span>
        <div style={{flex:1,minWidth:180}}><div style={{fontSize:14,fontWeight:800,color:C.gold,marginBottom:3}}>Security money payment needed</div><div style={{fontSize:13,color:C.sub,lineHeight:1.55}}>Pay {fmt2(me?.collateralDue ?? group.collateral)} security money (collateral) to secure your spot. It is returned when the cycle ends clean. The group cannot start until every member has paid.</div></div>
        <Btn style={{minHeight:48}} sm v="gold" onClick={()=>openAction('collateral')}>Pay security money {fmt2(me?.collateralDue ?? group.collateral)}</Btn>
      </motion.div>}
      {group.cycleStatus==='active'&&lateFeeOutstandingAmt>0&&me&&<motion.div variants={vIn} style={{background:`${C.red}0c`,border:`1px solid ${C.redD}`,borderRadius:13,padding:'15px 18px',marginBottom:18,display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
        <span style={{fontSize:28}} aria-hidden="true">⏰</span>
        <div style={{flex:1,minWidth:180}}><div style={{fontSize:14,fontWeight:800,color:C.red,marginBottom:3}}>Late fee outstanding</div><div style={{fontSize:12,color:C.sub,lineHeight:1.55}}>A late fee of {fmt2(lateFeeOutstandingAmt)} is still outstanding for Round {group.currentRound}. Paying the contribution does not waive it.</div></div>
        <Btn style={{minHeight:48}} sm v="danger" onClick={()=>openAction('latefee')}>Pay late fee {fmt2(lateFeeOutstandingAmt)}</Btn>
      </motion.div>}
      {group.cycleStatus==='active'&&<>
        <motion.div variants={vIn} className="stat-grid" style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:9,marginBottom:16}}>
          {[{l:'Total Pot',v:fmts(totalPot),c:C.teal},{l:'Collected',v:fmts(totalIn),c:C.green},{l:'Withdrawn',v:fmts(withdrawn),c:withdrawn?C.orange:C.muted},{l:'Paid Full',v:`${paidFull}/${Math.max(0,actives.length-1)}`,c:C.gold}].map(s=><div key={s.l} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:11,padding:'11px 13px'}}><div style={{fontSize:9.5,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:2}}>{s.l}</div><div style={{fontSize:19,fontWeight:900,color:s.c,fontFamily:FD}}>{s.v}</div></div>)}
        </motion.div>
        <motion.div variants={vIn} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,padding:'13px 15px',marginBottom:14}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:7}}><span style={{fontSize:13.5,fontWeight:800,color:C.text}}>Round {group.currentRound} — {collector?.user?.name??'Collector'}</span><span style={{fontSize:12.5,color:totalIn>=totalPot?C.green:C.gold}}>{fmts(totalIn)} / {fmts(totalPot)}</span></div>
          <Bar val={totalIn} max={totalPot} color={C.teal} h={8}/><div style={{fontSize:11,color:C.muted,marginTop:5}}>{fmts(totalPot-totalIn)} outstanding · Due: {group.nextPayoutDate??'TBD'}{withdrawn>0?` · ${fmts(withdrawn)} drawn early`:''}</div>
        </motion.div>
        <motion.div variants={vIn} style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:16}}>
          <Tag c={C.teal}>Security money: {fmt2(group.collateral)}</Tag><Tag c={C.orange}>Late fee: {fmts(group.lateFee)}</Tag><Tag c={C.sub}>Grace: {group.graceDays}d</Tag><Tag c={C.gold}>{group.frequency}</Tag><Tag c={C.muted}>Code: {group.inviteCode}</Tag>
        </motion.div>
      </>}

      <FailsafePanel group={group}/>
      {group.cycleStatus==='complete'&&<motion.div variants={vIn} style={{background:`${C.green}0c`,border:`1px solid ${C.greenD}`,borderRadius:13,padding:20,marginBottom:18,textAlign:'center'}}><div style={{fontSize:36,marginBottom:8}}>🎉</div><div style={{fontSize:18,fontWeight:900,color:C.green,fontFamily:FD}}>Cycle Complete!</div><div style={{fontSize:13,color:C.sub,marginTop:4}}>All {actives.length} members have collected.</div></motion.div>}

      <motion.div variants={vIn} role="tablist" aria-label="Group sections" style={{display:'flex',gap:2,background:C.sf,borderRadius:11,padding:4,marginBottom:16}}>
        {(['members','payouts','activity'] as const).map(t=><button key={t} role="tab" aria-selected={tab===t} onClick={()=>setTab(t)} style={{flex:1,minHeight:48,background:tab===t?C.card:'transparent',border:tab===t?`1px solid ${C.borderHi}`:'1px solid transparent',borderRadius:8,padding:'8px 4px',color:tab===t?C.text:C.muted,cursor:'pointer',fontSize:12,fontWeight:700,textTransform:'capitalize',fontFamily:'inherit',transition:'all .15s'}}>{t}</button>)}
      </motion.div>

      <motion.div variants={vIn}>
        {tab==='members'&&<div>
          {group.cycleStatus==='filling'&&<div style={{display:'grid',gridTemplateColumns:`repeat(${Math.min(4,group.maxMembers)},1fr)`,gap:8,marginBottom:14}}>
            {Array.from({length:group.maxMembers},(_,i)=>group.members?.[i]??null).map((m,i)=>m?<div key={m.id} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:11,padding:'11px 8px',textAlign:'center'}}><Avatar initials={ini(m.user?.name)} size={34} score={m.user?.trustScore} premium={m.isPremium}/><div style={{fontSize:11.5,fontWeight:700,color:C.text,marginTop:5}}>{m.user?.name?.split(' ')[0]??'Member'}</div><div style={{marginTop:4}}><Tag c={m.collateralPaid?C.green:C.red} sm>{m.collateralPaid?'✓ Paid':'Pending'}</Tag></div></div>:<div key={`e${i}`} style={{background:`${C.muted}0e`,border:`1.5px dashed ${C.border}`,borderRadius:11,minHeight:88,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center'}}><div style={{fontSize:20,color:C.muted}}>+</div><div style={{fontSize:10.5,color:C.muted,marginTop:2}}>Open</div></div>)}
          </div>}
          <div style={{fontSize:10.5,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:9}}>{actives.length} Active Members{group.cycleStatus==='active'?' · Collector exempt from paying':''}</div>
          {actives.sort((a,b)=>a.position-b.position).map(m=>{
            const isC=collector?.id===m.id; const rem=group.amount-(m.paidThisRound??0); const mW=m.withdrawals?.reduce((s,w)=>s+w.amount,0)??0
            const contrib=currentRound?.contributions?.find(c=>c.memberId===m.id)
            return <motion.div whileHover={{ y: -1 }} key={m.id} style={{background:isC?`${C.gold}05`:C.card,border:`1px solid ${isC?C.goldD:C.border}`,borderRadius:12,padding:'12px 14px',marginBottom:7}}>
              <div style={{display:'flex',gap:10,alignItems:'center'}}>
                <Avatar initials={ini(m.user?.name)} size={42} score={m.user?.trustScore} premium={m.isPremium} src={m.user?.avatarUrl??undefined}/>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap',marginBottom:2}}><span style={{fontSize:14,fontWeight:800,color:C.text}}>{m.user?.name??'Member'}</span>{isC&&<Tag c={C.gold}>🎯 Collecting</Tag>}{m.isPremium&&!isC&&<Tag c={C.purple} sm>⭐</Tag>}{m.hasCollected&&!isC&&<Tag c={C.blue} sm>Collected</Tag>}{m.defaultFlag&&<Tag c={C.red} sm>⚠ Default</Tag>}</div>
                  <div style={{fontSize:11,color:C.muted}}>#{m.position} · {(m.user?.totalPayments??0)>0?<><span style={{color:tCol(m.user?.trustScore??0)}}>{tLbl(m.user?.trustScore??0)}</span> ({m.user?.trustScore})</>:<span style={{color:C.sub}}>New</span>}</div>
                  {!isC&&group.cycleStatus==='active'&&<div style={{marginTop:6}}><div style={{display:'flex',justifyContent:'space-between',fontSize:11.5,marginBottom:2}}><span style={{color:C.muted}}>Contribution</span><span style={{color:rem>0?C.gold:C.green,fontWeight:700}}>{fmts(m.paidThisRound??0)}/{fmts(group.amount)}{rem>0?` (${fmts(rem)} left)`:' ✓'}</span></div><Bar val={m.paidThisRound??0} max={group.amount} color={rem>0?C.gold:C.green}/></div>}
                  {isC&&mW>0&&<div style={{marginTop:4,fontSize:11.5,color:C.orange}}>Drawn: {fmts(mW)} · Remaining: {fmts(totalPot-mW)}</div>}
                </div>
                <div style={{display:'flex',flexDirection:'column',gap:5,alignItems:'flex-end',flexShrink:0}}>
                  {!isC&&m.userId!==user?.id&&rem>0&&isAdmin&&<Btn style={{minHeight:48}} sm v="ghost" onClick={()=>markPaid({memberId:m.id,contributionId:contrib?.id,amount:group.amount})}>Mark Paid</Btn>}
                  {!isC&&isAdmin&&<Btn style={{minHeight:48}} sm v="danger" onClick={()=>setModal({t:'exit',m})}>Exit</Btn>}
                </div>
              </div>
            </motion.div>
          })}
          {(group.members?.filter(m=>m.waitlist)??[]).length>0&&<><Divr label="Waitlist"/>{group.members?.filter(m=>m.waitlist).map(m=><div key={m.id} style={{background:`${C.gold}07`,border:`1px solid ${C.goldD}`,borderRadius:11,padding:'10px 13px',marginBottom:7,display:'flex',alignItems:'center',gap:10}}><Avatar initials={ini(m.user?.name)} size={36} score={m.user?.trustScore}/><div style={{flex:1}}><div style={{fontSize:13.5,fontWeight:700,color:C.text}}>{m.user?.name??'Member'}</div><div style={{fontSize:11.5,color:C.muted}}>Waitlist · #{m.position}</div></div>{isAdmin&&<Btn style={{minHeight:48}} sm v="outline" onClick={()=>promote(m.id)}>Promote</Btn>}</div>)}</>}
          {(group.members?.filter(m=>m.status==='forfeit')??[]).length>0&&<><Divr label="Forfeited"/>{group.members?.filter(m=>m.status==='forfeit').map(m=><div key={m.id} style={{background:`${C.red}07`,border:`1px solid ${C.redD}`,borderRadius:11,padding:'10px 13px',marginBottom:7,display:'flex',alignItems:'center',gap:10}}><Avatar initials={ini(m.user?.name)} size={36} score={m.user?.trustScore}/><div style={{flex:1}}><div style={{fontSize:13.5,fontWeight:700,color:C.text}}>{m.user?.name??'Member'}</div><div style={{fontSize:11.5,color:C.red}}>Debt: {fmts(m.debt)}</div></div><Tag c={C.red}>Forfeited</Tag></div>)}</>}
        </div>}

        {tab==='payouts'&&<div>{actives.sort((a,b)=>a.position-b.position).map(m=>{
          const st=m.position<group.currentRound?'done':m.position===group.currentRound?'current':'upcoming'
          const col=st==='done'?C.green:st==='current'?C.gold:C.muted; const mW=m.withdrawals?.reduce((s,w)=>s+w.amount,0)??0
          return <motion.div whileHover={{ x: 2 }} key={m.id} style={{display:'flex',alignItems:'center',gap:11,background:st==='current'?`${C.gold}05`:C.card,border:`1px solid ${st==='current'?C.goldD:C.border}`,borderRadius:11,padding:'11px 14px',marginBottom:7}}>
            <div style={{width:26,height:26,borderRadius:'50%',background:`${col}1e`,border:`1.5px solid ${col}35`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,fontWeight:900,color:col,flexShrink:0}}>{m.position}</div>
            <Avatar initials={ini(m.user?.name)} size={36} score={m.user?.trustScore} premium={m.isPremium}/>
            <div style={{flex:1}}><div style={{fontSize:13,fontWeight:700,color:C.text}}>{m.user?.name??'Member'}{m.isPremium?' ⭐':''}</div><div style={{fontSize:11,color:C.muted}}>{st==='current'&&mW>0&&<span style={{color:C.orange}}>Drawn: {fmts(mW)} · </span>}{(m.user?.totalPayments??0)>0?`Trust ${m.user?.trustScore}`:'New member'}</div></div>
            <div style={{textAlign:'right'}}><div style={{fontSize:15,fontWeight:900,color:col,fontFamily:FD}}>{fmts(totalPot)}</div><Tag c={col} sm>{st==='done'?'Collected':st==='current'?'This Round':'Upcoming'}</Tag></div>
          </motion.div>
        })}</div>}

        {tab==='activity'&&<div>
          {(group.logs??[]).length===0&&<div style={{textAlign:'center',color:C.muted,padding:40,fontSize:13}}>No activity yet</div>}
          {(group.logs??[]).map(e=><div key={e.id} style={{display:'flex',gap:10,padding:'10px 0',borderBottom:`1px solid ${C.border}`}}>
            <div style={{width:28,height:28,borderRadius:8,background:`${LOG_C[e.type]??C.muted}16`,border:`1px solid ${LOG_C[e.type]??C.muted}28`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:13,flexShrink:0}}>{LOG_I[e.type]??'•'}</div>
            <div style={{flex:1}}><div style={{fontSize:12.5,color:C.text,lineHeight:1.55}}>{e.text}</div><div style={{fontSize:10.5,color:C.muted,marginTop:2}}>{new Date(e.createdAt).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</div></div>
          </div>)}
        </div>}
      </motion.div>

      <AnimatePresence>
        {modal&&typeof modal==='object'&&'t' in modal&&modal.t==='pay'&&<PaymentFlow amount={group.amount-(modal.m.paidThisRound??0)} type="contribution" purpose={`Round ${group.currentRound} — ${group.name}`} groupId={group.id} roundId={currentRound?.id} contributionId={currentRound?.contributions?.find(c=>c.memberId===modal.m.id)?.id} onClose={()=>setModal(null)} onSuccess={()=>setModal(null)}/>}
        {modal&&typeof modal==='object'&&'t' in modal&&modal.t==='wd'&&collector&&<WithdrawModal group={group} collector={modal.m} onClose={()=>setModal(null)}/>}
        {modal&&typeof modal==='object'&&'t' in modal&&modal.t==='exit'&&<ExitModal group={group} member={modal.m} onClose={()=>setModal(null)}/>}
        {modal==='collateral'&&me&&<PaymentFlow amount={me.collateralDue ?? group.collateral} type="collateral" purpose={`Collateral — ${group.name}`} groupId={group.id} memberId={me.id} onClose={()=>setModal(null)} onSuccess={()=>setModal(null)}/>}
        {modal==='latefee'&&me&&currentRound&&<PaymentFlow amount={lateFeeOutstandingAmt} type="late_fee" purpose={`Late fee — ${group.name} Round ${group.currentRound}`} groupId={group.id} roundId={currentRound.id} contributionId={myContrib?.id} memberId={me.id} onClose={()=>setModal(null)} onSuccess={()=>setModal(null)}/>}
        {modal==='invite'&&<InviteModal group={group} onClose={()=>setModal(null)}/>}
        {modal==='premium'&&<PremiumModal onClose={()=>setModal(null)}/>}
        {modal==='link-phone'&&<PhoneLinkModal onClose={()=>setModal(null)}/>}
        {modal==='complete'&&currentRound&&<Modal title="Complete This Round?" sub={`Round ${group.currentRound} — ${collector?.user?.name??'collector'} collecting`} onClose={()=>setModal(null)}>
          <div style={{background:C.sf,borderRadius:11,padding:14,marginBottom:16,fontSize:13.5,color:C.sub,lineHeight:2}}>
            <div>Full pot: <strong style={{color:C.text}}>{fmt2(totalPot)}</strong> · Paid in full: <strong style={{color:C.text}}>{paidFull}/{Math.max(0,actives.length-1)}</strong></div>
            <div>Verified cash collected: <strong style={{color:C.text}}>{fmt2(cashCollected)}</strong>{lateFeeCredit>0&&<> + late-fee pot credit <strong style={{color:C.text}}>{fmt2(lateFeeCredit)}</strong></>}</div>
            {manualCollected>0&&<div style={{color:C.orange}}>Marked paid outside eSusu: <strong>{fmt2(manualCollected)}</strong> — this cannot fund the payout.</div>}
            {!hasCashSplit&&<div style={{color:C.orange}}>Verified-cash split not shown by the server yet — the figures above use total paid in; the server confirms exact cash before paying.</div>}
            {withdrawn>0&&<div>Already withdrawn early: <strong style={{color:C.orange}}>−{fmt2(withdrawn)}</strong> (never charged platform fee again, even if Premium lapsed)</div>}
            <div>Platform fee ({collector?.isPremium?'0% Premium':`${feePct}% on cash still to pay out`}): <strong style={{color:C.text}}>−{fmt2(commission)}</strong></div>
            <div>Net to collector: <strong style={{color:C.green}}>{fmt2(Math.max(0,netToCollector))}</strong> — received in full; the {fmt2(TRANSFER_FEE_GHS)} transfer cost is paid by the platform.</div>
            {paidFull<actives.length-1&&<div style={{color:C.orange}}>⚠ {actives.length-1-paidFull} member(s) haven&apos;t paid in full</div>}
          </div>
          {isShortPot&&<label style={{display:'flex',gap:9,alignItems:'flex-start',fontSize:13,color:C.sub,lineHeight:1.6,marginBottom:14,cursor:'pointer',minHeight:48}}>
            <input type="checkbox" checked={confirmShortfall} onChange={e=>setConfirmShortfall(e.target.checked)} style={{marginTop:2,width:18,height:18,flexShrink:0}}/>
            <span><strong style={{color:C.orange}}>Short pot:</strong> verified cash {fmt2(cashWithCredit)} is less than the {fmt2(totalPot)} pot. I confirm paying the short pot now, with the shortfall on record.</span>
          </label>}
          {isShortPot&&!confirmShortfall&&<div style={{fontSize:12.5,color:C.orange,marginBottom:10}}>Tick the short-pot confirmation above to enable completing this round, or collect the rest first.</div>}
          {completeErr&&<div role="alert" style={{color:C.red,fontSize:13,marginBottom:12}}>{completeErr}</div>}
          <div style={{display:'flex',gap:8}}>
            <Btn style={{minHeight:48}} v="ghost" full onClick={()=>setModal(null)}>Cancel</Btn>
            <Btn style={{minHeight:48}} v="gold" full icon="→" loading={completing||completingShortfall} disabled={isShortPot&&!confirmShortfall} onClick={async()=>{
              setCompleteErr('')
              if(isShortPot){
                setCompletingShortfall(true)
                const {error}=await post(`/api/groups/${group.id}/complete-round`,{roundId:currentRound.id,confirmShortfall:true})
                setCompletingShortfall(false)
                if(error){ setCompleteErr(String(error)); return }
                addToast('Round payout initiated — completes when Paystack confirms','success'); setModal(null)
              } else { completeRound(currentRound.id); setModal(null) }
            }}>Complete &amp; Advance</Btn>
          </div>
        </Modal>}
      </AnimatePresence>
    </motion.div>
  )
}
