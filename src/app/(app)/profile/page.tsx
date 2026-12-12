'use client'
import { useState, useRef } from 'react'
import { useProfile, useUpdateProfile, useSubmitId, useUploadAvatar, usePaymentMethods, useAddPaymentMethod, useDeletePaymentMethod, useTxHistory, useLogout, useGroups, normalizeGhanaPhone } from '@/hooks'
import Link from 'next/link'
import { useStore } from '@/store'
import { Avatar, Bar, Btn, Inp, Sel, Lbl, Divr, Spin, Skeleton, Tag, ErrorState, ReceiptList } from '@/components/ui'
import { PremiumModal, AIAdvisor, PhoneLinkModal } from '@/components/groups'
import type { PaymentMethod } from '@/types'

const C={teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',green:'#22d17a',greenD:'#052e1a',red:'#ff4d6d',orange:'#ff8c42',blue:'#4d9fff',text:'#e8ecff',sub:'#7a8aaa',muted:'#94a8cc',card:'#111827',border:'#1e2a3a',sf:'#0c0f1c',premBg:'#1a1000',premBdr:'rgba(245,166,35,.22)'}
const FD="'Playfair Display',Georgia,serif"
const tCol=(s:number)=>s>=85?C.green:s>=65?C.gold:C.red
const tLbl=(s:number)=>s>=85?'Trusted':s>=65?'Fair':'At Risk'
const fmts=(n:number)=>`GHS ${Number(n).toLocaleString('en-GH',{maximumFractionDigits:0})}`
const VER={unverified:{c:C.red,l:'Unverified',i:'✗'},pending:{c:C.gold,l:'Pending',i:'⏳'},verified:{c:C.green,l:'Verified',i:'✓'},rejected:{c:C.red,l:'Rejected',i:'✗'}} as const
const SECS=[{id:'overview',i:'👤',l:'Overview'},{id:'edit',i:'✏️',l:'Edit Profile'},{id:'id',i:'🪪',l:'ID Verification'},{id:'payments',i:'💳',l:'Payment Methods'},{id:'receipts',i:'🧾',l:'Receipts'},{id:'analytics',i:'📊',l:'Analytics'},{id:'groups',i:'👥',l:'My Groups'},{id:'account',i:'⚙️',l:'Account & Support'}]

export default function ProfilePage() {
  const {user,groups}=useStore(); const {isLoading,isError:profileError,error:profileErr,refetch:refetchProfile,isFetching:profileFetching}=useProfile()
  const [sec,setSec]=useState('overview'); const [modal,setModal]=useState<null|'premium'|'ai'|'addPM'|'link-phone'>(null)
  const logout=useLogout()
  if(isLoading&&!user) return <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:300}}><Spin size={42}/></div>
  if(!user) return <div style={{padding:'32px 18px',maxWidth:560,margin:'0 auto'}}><ErrorState title="Could not load your profile" message={profileErr instanceof Error?profileErr.message:'Check your connection and try again. Your account has not been deleted.'} onRetry={()=>refetchProfile()} retrying={profileFetching}/><Btn v="danger" full onClick={logout}>Log out and sign in again</Btn></div>
  const ver=VER[user.verificationStatus as keyof typeof VER]??VER.unverified
  return (
    <div className="profile-layout" style={{display:'flex',minHeight:'calc(100vh - 56px)'}}>
      <div className="profile-sidebar" style={{width:196,background:C.sf,borderRight:`1px solid ${C.border}`,flexShrink:0,paddingTop:14}}>
        <div style={{padding:'0 13px 13px',borderBottom:`1px solid ${C.border}`,marginBottom:7}}>
          <div style={{display:'flex',alignItems:'center',gap:9}}>
            <Avatar initials={(user.name??'ME').slice(0,2).toUpperCase()} size={42} score={user.trustScore} premium={user.isPremium} src={user.avatarUrl??undefined}/>
            <div style={{minWidth:0}}><div style={{fontSize:14,fontWeight:800,color:C.text,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{user.name??'Member'}</div><div style={{fontSize:12.5,color:ver.c,fontWeight:700}}>{ver.i} {ver.l}</div></div>
          </div>
        </div>
        <nav aria-label="Profile sections">
        {SECS.map(s=><button type="button" key={s.id} aria-current={sec===s.id?'page':undefined} onClick={()=>setSec(s.id)} className="side-item" style={{display:'flex',alignItems:'center',gap:8,width:'100%',textAlign:'left',fontFamily:'inherit',border:'none',padding:'12px 14px',minHeight:48,background:sec===s.id?`${C.teal}10`:'transparent',borderRight:sec===s.id?`3px solid ${C.teal}`:'3px solid transparent',cursor:'pointer',transition:'all .15s'}}>
          <span style={{fontSize:14}} aria-hidden="true">{s.i}</span><span style={{fontSize:14,fontWeight:sec===s.id?800:500,color:sec===s.id?C.text:C.sub}}>{s.l}</span>
        </button>)}
        </nav>
        <div style={{margin:'12px 11px 0'}}>
          {user.isPremium?<div style={{background:C.premBg,border:`1px solid ${C.premBdr}`,borderRadius:10,padding:11}}><div style={{fontSize:12.5,fontWeight:800,color:C.gold,marginBottom:2}}>⭐ Premium Active</div><div style={{fontSize:12,color:C.sub}}>Active until {user.premiumExpiresAt?.split('T')[0]??'—'}</div></div>:<div style={{background:C.premBg,border:`1px solid ${C.premBdr}`,borderRadius:10,padding:11}}><div style={{fontSize:12.5,fontWeight:800,color:C.gold,marginBottom:7}}>⭐ Upgrade</div><Btn sm v="premium" full onClick={()=>setModal('premium')}>Get Premium</Btn></div>}
        </div>
        <div style={{margin:'14px 11px 0',display:'flex',flexDirection:'column',gap:8}}>
          <Btn sm v="danger" full onClick={logout}>Log out</Btn>
          <div style={{fontSize:13,color:C.muted,display:'flex',gap:10,flexWrap:'wrap',padding:'2px 2px 12px'}}>
            <Link href="/rules" style={{color:C.sub,padding:'12px 6px',minHeight:48,display:'inline-flex',alignItems:'center'}}>Susu Rules</Link>
            <Link href="/support" style={{color:C.sub,padding:'12px 6px',minHeight:48,display:'inline-flex',alignItems:'center'}}>Support</Link>
            <Link href="/privacy" style={{color:C.sub,padding:'12px 6px',minHeight:48,display:'inline-flex',alignItems:'center'}}>Privacy</Link>
            <Link href="/terms" style={{color:C.sub,padding:'12px 6px',minHeight:48,display:'inline-flex',alignItems:'center'}}>Terms</Link>
          </div>
        </div>
      </div>
      <div style={{flex:1,padding:'22px 26px',overflowY:'auto',paddingBottom:76,minWidth:0}}>
        {sec==='overview'&&<OverviewSec user={user} groups={groups} onAI={()=>setModal('ai')} onPremium={()=>setModal('premium')}/>}
        {sec==='edit'&&<EditSec onLinkPhone={()=>setModal('link-phone')}/>}
        {sec==='id'&&<IDSec/>}
        {profileError&&<div role="alert" style={{background:'#3d2800',border:'1px solid #f5a62355',borderRadius:12,padding:'12px 16px',marginBottom:16,fontSize:14,lineHeight:1.6,color:'#f5d9a0'}}>Showing your last loaded profile — refreshing failed, so details may be out of date. <button type="button" onClick={()=>refetchProfile()} style={{background:'none',border:'none',color:C.teal,fontWeight:900,cursor:'pointer',fontFamily:'inherit',fontSize:14,padding:'12px 4px',minHeight:48}}>Retry</button></div>}
        {sec==='payments'&&<PaymentsSec onAddNew={()=>setModal('addPM')}/>}
        {sec==='receipts'&&<ReceiptsSec/>}
        {sec==='analytics'&&<AnalyticsSec user={user}/>}
        {sec==='groups'&&<MyGroupsSec groups={groups} userId={user.id}/>}
        {sec==='account'&&<AccountSec/>}
      </div>
      {modal==='premium'&&<PremiumModal onClose={()=>setModal(null)}/>}
      {modal==='ai'&&<AIAdvisor onClose={()=>setModal(null)}/>}
      {modal==='addPM'&&<AddPMModal onClose={()=>setModal(null)}/>}
      {modal==='link-phone'&&<PhoneLinkModal onClose={()=>setModal(null)}/>}
    </div>
  )
}

function OverviewSec({user,groups,onAI,onPremium}:any) {
  const ver=VER[user.verificationStatus as keyof typeof VER]??VER.unverified
  const otr=user.totalPayments?Math.round((user.onTimePayments/user.totalPayments)*100):null
  return <div>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:15,padding:22,marginBottom:20,display:'flex',gap:18,alignItems:'flex-start',flexWrap:'wrap'}}>
      <Avatar initials={(user.name??'ME').slice(0,2).toUpperCase()} size={68} score={user.trustScore} premium={user.isPremium} src={user.avatarUrl??undefined}/>
      <div style={{flex:1,minWidth:160}}>
        <div style={{display:'flex',alignItems:'center',gap:9,flexWrap:'wrap',marginBottom:5}}><span style={{fontSize:22,fontWeight:900,color:C.text,fontFamily:FD}}>{user.name??'Member'}</span>{user.isPremium&&<Tag c={C.gold}>⭐ Premium</Tag>}<Tag c={ver.c}>{ver.i} {ver.l}</Tag></div>
        <div style={{fontSize:14,color:C.sub,marginBottom:9}}>{user.phone} · Since {user.createdAt?.split('T')[0]}</div>
        {user.totalPayments>0?<div style={{display:'flex',alignItems:'center',gap:8}}><div style={{width:100}}><Bar val={user.trustScore} max={100} color={tCol(user.trustScore)} h={6}/></div><span style={{fontSize:14,color:tCol(user.trustScore),fontWeight:700}}>Trust {user.trustScore} — {tLbl(user.trustScore)}</span></div>:<div style={{fontSize:14,color:C.sub,fontWeight:700}}>Trust: New — score builds after your first payments</div>}
      </div>
    </div>
    <div className="stat-grid" style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:11,marginBottom:20}}>
      {[{i:'💰',l:'Contributed',v:fmts(user.totalContributed),c:C.teal},{i:'🎯',l:'Collected',v:fmts(user.totalCollected),c:C.green},{i:'✅',l:'On-Time',v:otr===null?'New':`${otr}%`,c:C.gold},{i:'👥',l:'Groups',v:groups.length,c:C.blue},{i:'🔄',l:'Rounds',v:user.roundsCompleted,c:C.text},{i:'🔥',l:'Streak',v:`${user.streak}r`,c:C.orange}].map((s:any)=><div key={s.l} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,padding:'13px 14px'}}><div style={{fontSize:18,marginBottom:5}}>{s.i}</div><div style={{fontSize:12,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:3}}>{s.l}</div><div style={{fontSize:20,fontWeight:900,color:s.c,fontFamily:FD}}>{s.v}</div></div>)}
    </div>
    <div style={{background:`${C.teal}0a`,border:`1px solid ${C.tealD}`,borderRadius:13,padding:'14px 18px',display:'flex',alignItems:'center',gap:13,flexWrap:'wrap'}}>
      <div style={{width:42,height:42,borderRadius:'50%',background:`linear-gradient(135deg,${C.teal},#a78bfa)`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:20,flexShrink:0}}>🤖</div>
      <div style={{flex:1}}><div style={{fontSize:14,fontWeight:800,color:C.text}}>AI Susu Advisor</div><div style={{fontSize:13.5,color:C.sub,marginTop:2}}>Summary from your saved data · Risk flags · Reminder drafts</div></div>
      <Btn sm v="outline" onClick={onAI}>Open Advisor</Btn>
    </div>
  </div>
}

function EditSec({onLinkPhone}:{onLinkPhone():void}) {
  const {user}=useStore(); const {mutate:update,isPending}=useUpdateProfile(); const {mutate:upload,isPending:uploading}=useUploadAvatar()
  const [name,setName]=useState(user?.name??''); const fileRef=useRef<HTMLInputElement>(null)
  return <div style={{maxWidth:440}}>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:18}}>Edit Profile</h2>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:22}}>
      <div style={{marginBottom:14}}><Lbl htmlFor="edit-name">Full Name</Lbl><Inp id="edit-name" value={name} onChange={setName} placeholder="Your full name" autoComplete="name"/></div>
      <div style={{marginBottom:14}}><Lbl>Phone Number</Lbl>
        <div style={{background:C.sf,border:`1.5px solid ${C.border}`,borderRadius:10,padding:'11px 13px',fontSize:14,color:C.text}}>{user?.phone??'No phone linked yet'}</div>
        <p style={{fontSize:13,color:C.muted,marginTop:6,lineHeight:1.6}}>Phone numbers cannot be edited directly. To {user?.phone?'change':'link'} your number, verify the new number with an SMS code.</p>
        <div style={{marginTop:8}}><Btn sm v="outline" onClick={onLinkPhone}>{user?.phone?'Change phone via SMS code':'Link phone via SMS code'}</Btn></div>
      </div>
      <div style={{marginBottom:22}}><Lbl>Profile Photo</Lbl>
        <div style={{display:'flex',alignItems:'center',gap:13,padding:'12px 13px',background:C.sf,border:`2px dashed ${C.border}`,borderRadius:10,cursor:'pointer'}} onClick={()=>fileRef.current?.click()}>
          <Avatar initials={(user?.name??'ME').slice(0,2).toUpperCase()} size={50} score={user?.trustScore} src={user?.avatarUrl??undefined}/>
          <div style={{flex:1}}><div style={{fontSize:14,color:C.text,fontWeight:700}}>{uploading?'Uploading…':'Upload photo'}</div><div style={{fontSize:13,color:C.muted}}>JPG / PNG · Max 5MB</div></div>
          {uploading?<Spin size={20}/>:<Btn sm v="ghost">Browse</Btn>}
        </div>
        <input ref={fileRef} type="file" accept="image/*" style={{display:'none'}} onChange={e=>{const f=e.target.files?.[0];if(f)upload(f)}}/>
      </div>
      <Btn full loading={isPending} disabled={!name.trim()} onClick={()=>update({name})}>Save Changes</Btn>
    </div>
  </div>
}

function IDSec() {
  const {user,notifications}=useStore(); const {mutate:submit,isPending}=useSubmitId()
  const rejectionNote=(user as any)?.verificationNote??(user as any)?.rejectionReason??(user as any)?.idRejectionReason??
    notifications.find(n=>/verification rejected/i.test(n.title))?.body?.replace(/^Your verification was rejected\.\s*Reason:\s*/i,'')
  const [selectedDoc, setSelectedDoc] = useState<string | null>(null)
  const [idNumber, setIdNumber] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  
  const ver=VER[user?.verificationStatus as keyof typeof VER]??VER.unverified
  const DOCS=["Ghana Card / National ID","International Passport","Driver's Licence","Voter's ID Card","SSNIT Card"]

  const onSelectDoc = (doc: string) => {
    if (isPending) return
    if (idNumber.replace(/[^a-zA-Z0-9]/g, '').length < 6) return
    setSelectedDoc(doc)
    fileRef.current?.click()
  }

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file && selectedDoc) {
      submit({ file, docType: selectedDoc, idNumber })
    }
  }

  return <div style={{maxWidth:460}}>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:5}}>ID Verification</h2>
    <p style={{fontSize:14,color:C.sub,marginBottom:14,lineHeight:1.7}}>Upload a government-issued ID. <strong style={{color:C.text}}>No verified ID, no payout</strong> — a platform rule in every group, including family. One ID per account.</p>
    <div style={{background:C.sf,border:`1px solid ${C.border}`,borderRadius:12,padding:'14px 16px',marginBottom:16,fontSize:14,color:C.sub,lineHeight:1.7}}>
      <div style={{fontWeight:900,color:C.text,marginBottom:6}}>Why we ask, and what happens to it</div>
      <ul style={{margin:0,paddingLeft:20,display:'grid',gap:6}}>
        <li><strong style={{color:C.text}}>Why the number:</strong> to stop one person collecting with several accounts, and to check the ID is really yours before money is paid out.</li>
        <li><strong style={{color:C.text}}>The number is hashed:</strong> we store a one-way fingerprint of it, not the number itself, and use it only for that duplicate check.</li>
        <li><strong style={{color:C.text}}>A person reviews it:</strong> the operator (Emmanuel Jimah Bakeri, Septnova) checks the photo manually. It is private — group members and your group admin never see your ID photo or number.</li>
        <li><strong style={{color:C.text}}>Timing:</strong> we aim to finish the review within 2 working days. The result shows here; if it is rejected, the reason shows here too.</li>
      </ul>
    </div>
    <div style={{background:C.card,border:`2px solid ${ver.c}28`,borderRadius:13,padding:17,marginBottom:16}}>
      <div style={{display:'flex',alignItems:'center',gap:11}}><div style={{width:42,height:42,borderRadius:10,background:`${ver.c}16`,border:`1px solid ${ver.c}28`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:20}}>{ver.i}</div><div><div style={{fontSize:14,fontWeight:800,color:ver.c}}>{ver.l}</div><div style={{fontSize:13.5,color:C.sub}}>{user?.verificationStatus==='pending'?'Under manual review — we aim to finish within 2 working days; the result will show here':user?.verificationStatus==='verified'?'Your identity has been verified':user?.verificationStatus==='rejected'?(rejectionNote?`Rejected: ${rejectionNote}`:'Rejected — no reason was recorded. Ask on the support page, or upload a clearer photo below.'):'Upload a government-issued ID to get verified'}</div></div></div>
    </div>
    {user?.verificationStatus!=='verified'&&<div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:18}}>
      <div style={{fontSize:14.5,fontWeight:800,color:C.text,marginBottom:12}}>Choose Document</div>
      <div style={{marginBottom:12}}><Lbl req>ID number (exactly as printed)</Lbl><Inp value={idNumber} onChange={setIdNumber} placeholder="e.g. GHA-000000000-0" ariaLabel="ID number"/></div>
      <input ref={fileRef} type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={onFileChange}/>
      {DOCS.map(doc=><button type="button" key={doc} disabled={isPending} onClick={()=>onSelectDoc(doc)} style={{display:'flex',alignItems:'center',gap:10,width:'100%',textAlign:'left',fontFamily:'inherit',padding:'13px',minHeight:52,background:C.sf,border:`1px solid ${C.border}`,borderRadius:9,marginBottom:7,cursor:isPending?'not-allowed':'pointer',opacity:isPending ? 0.5 : 1,transition:'border-color .15s'}} onMouseEnter={e=>{if(!isPending)(e.currentTarget as HTMLElement).style.borderColor=C.teal}} onMouseLeave={e=>{(e.currentTarget as HTMLElement).style.borderColor=C.border}}>
        <span style={{fontSize:18}}>🪪</span><span style={{flex:1,fontSize:14,color:C.text}}>{doc}</span>{isPending && selectedDoc === doc ?<Spin size={16}/>:<span style={{fontSize:14,color:C.teal}}>Upload -&gt;</span>}
      </button>)}
      <div style={{marginTop:12,fontSize:13.5,color:C.muted,lineHeight:1.7,padding:'11px 13px',background:C.sf,borderRadius:8}}>🔒 Stored in private storage, reviewed manually by the operator, never shown to group members or your group admin. Only upload an ID you are comfortable sharing for verification. Questions first? <Link href="/support" style={{color:C.teal,fontWeight:800}}>Ask support</Link> or read the <Link href="/privacy" style={{color:C.teal,fontWeight:800}}>privacy policy</Link>.</div>
    </div>}
  </div>
}

function PaymentsSec({onAddNew}:{onAddNew():void}) {
  const {data:methods=[],isLoading,isError,error,refetch,isFetching}=usePaymentMethods(); const {mutate:del}=useDeletePaymentMethod()
  return <div style={{maxWidth:460}}>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:18}}>Payment Methods</h2>
    {isLoading&&[0,1].map(i=><div key={i} style={{marginBottom:9}}><Skeleton h={58} r={12}/></div>)}
    {!isLoading&&isError&&methods.length===0&&<ErrorState title="Could not load payment methods" message={error instanceof Error?error.message:undefined} onRetry={()=>refetch()} retrying={isFetching}/>}
    {!isLoading&&!isError&&methods.length===0&&<p style={{fontSize:14,color:C.sub,lineHeight:1.65,marginBottom:14}}>No payment methods saved yet. Add the Mobile Money number payouts should go to — it must be your own number.</p>}
    {methods.map((pm:PaymentMethod)=><div key={pm.id} style={{background:C.card,border:`1px solid ${pm.isDefault?C.tealD:C.border}`,borderRadius:12,padding:'13px 15px',marginBottom:9,display:'flex',alignItems:'center',gap:11}}>
      <div style={{width:40,height:40,borderRadius:10,background:`${C.gold}12`,border:`1px solid ${C.gold}22`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:20}}>{pm.type==='momo'?'📱':'🏦'}</div>
      <div style={{flex:1}}><div style={{fontSize:13.5,fontWeight:800,color:C.text}}>{pm.provider}</div><div style={{fontSize:13.5,color:C.sub}}>{pm.number}</div></div>
      {pm.isDefault&&<Tag c={C.green}>Default</Tag>}
      {!pm.isDefault&&<button aria-label={`Remove ${pm.provider} ${pm.number}`} onClick={()=>del(pm.id)} style={{background:'none',border:'none',color:C.muted,cursor:'pointer',fontSize:22,lineHeight:1,width:48,height:48,flexShrink:0}}>×</button>}
    </div>)}
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:9,marginTop:12}}>
      {[{i:'📱',l:'Add MoMo',s:'MTN, Vodafone, AirtelTigo'},{i:'🏦',l:'Add Bank',s:'GCB, Ecobank, Stanbic…'}].map(a=><div key={a.l} onClick={onAddNew} style={{background:C.sf,border:`2px dashed ${C.border}`,borderRadius:12,padding:'14px 11px',textAlign:'center',cursor:'pointer',transition:'border-color .15s'}} onMouseEnter={e=>(e.currentTarget as HTMLElement).style.borderColor=C.teal} onMouseLeave={e=>(e.currentTarget as HTMLElement).style.borderColor=C.border}>
        <div style={{fontSize:26,marginBottom:6}}>{a.i}</div><div style={{fontSize:14,fontWeight:800,color:C.text}}>{a.l}</div><div style={{fontSize:13,color:C.muted}}>{a.s}</div>
      </div>)}
    </div>
  </div>
}

function ReceiptsSec() {
  const {data:txs=[],isLoading,isError,error,refetch,isFetching}=useTxHistory()
  return <div style={{maxWidth:640}}>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:8}}>Receipts</h2>
    <p style={{fontSize:14,color:C.sub,lineHeight:1.65,marginBottom:16}}>Every payment in and out, with the amount, any Paystack fee, the total, the status and the reference. Keep the reference if you ever need support.</p>
    {isLoading&&[0,1,2].map(i=><div key={i} style={{marginBottom:9}}><Skeleton h={84} r={12}/></div>)}
    {!isLoading&&isError&&txs.length===0&&<ErrorState title="Could not load your receipts" message={error instanceof Error?error.message:undefined} onRetry={()=>refetch()} retrying={isFetching}/>}
    {!isLoading&&isError&&txs.length>0&&<div role="alert" style={{background:'#3d2800',border:'1px solid #f5a62355',borderRadius:12,padding:'12px 16px',marginBottom:14,fontSize:14,lineHeight:1.6,color:'#f5d9a0'}}>Showing your last loaded receipts — refreshing failed. <button type="button" onClick={()=>refetch()} style={{background:'none',border:'none',color:C.teal,fontWeight:900,cursor:'pointer',fontFamily:'inherit',fontSize:14,padding:'12px 4px',minHeight:48}}>Retry</button></div>}
    {!isLoading&&!(isError&&txs.length===0)&&<ReceiptList txs={txs} limit={50}/>}
  </div>
}

function AnalyticsSec({user}:any) {
  const {data:txs=[],isLoading,isError:txError,error:txErr,refetch:refetchTxs,isFetching:txFetching}=useTxHistory()
  const monthly:Record<string,{paid:number,ok:boolean}>={};
  txs.filter((t:any)=>t.type==='contribution'&&t.status==='success').forEach((t:any)=>{const m=(t.confirmedAt??t.initiatedAt??'').slice(0,7);if(!m)return;if(!monthly[m])monthly[m]={paid:0,ok:false};monthly[m].paid+=Number(t.amount);if(t.confirmedAt)monthly[m].ok=true})
  const history=Object.entries(monthly).slice(-6).map(([k,v])=>({m:new Date(k+'-01').toLocaleString('default',{month:'short'}),p:v.paid,ok:v.ok}))
  const maxP=Math.max(...history.map(h=>h.p),1); const otr=user.totalPayments?Math.round((user.onTimePayments/user.totalPayments)*100):null
  return <div>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:18}}>Analytics</h2>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:20,marginBottom:14}}>
      <div style={{fontSize:14,fontWeight:800,color:C.text,marginBottom:18}}>Payment History</div>
      {isLoading?<Skeleton h={100}/>:txError&&txs.length===0?<ErrorState title="Could not load payment history" message={txErr instanceof Error?txErr.message:undefined} onRetry={()=>refetchTxs()} retrying={txFetching}/>:history.length===0?<div style={{textAlign:'center',color:C.muted,padding:'20px 0',fontSize:14}}>No payment history yet</div>:<div style={{display:'flex',gap:9,alignItems:'flex-end',height:110}}>
        {history.map((h,i)=>{const ht=Math.max(16,Math.round((h.p/maxP)*88));return <div key={i} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:3}}>
          <div style={{fontSize:12,fontWeight:700,color:h.ok?C.green:C.red}}>{fmts(h.p)}</div>
          <div style={{width:'100%',height:ht,background:h.ok?`${C.green}32`:`${C.red}20`,borderRadius:'4px 4px 0 0'}}/>
          <div style={{fontSize:12,color:C.muted}}>{h.m}</div><div style={{fontSize:9,color:h.ok?C.green:C.red,fontWeight:700}}>{h.ok?'✓':'Late'}</div>
        </div>})}
      </div>}
    </div>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:20,marginBottom:14}}>
      <div style={{fontSize:14,fontWeight:800,color:C.text,marginBottom:14}}>Trust Score</div>
      {user.totalPayments>0?<>
        <div style={{fontSize:14,color:C.sub,lineHeight:2}}>
          <div>On-time payments: <strong style={{color:C.text}}>{user.onTimePayments} of {user.totalPayments} ({otr}%)</strong></div>
          <div>Rounds completed: <strong style={{color:C.text}}>{user.roundsCompleted}</strong></div>
          <div>Current streak: <strong style={{color:C.text}}>{user.streak} rounds</strong></div>
          <div>Total contributed: <strong style={{color:C.text}}>{fmts(user.totalContributed)}</strong></div>
        </div>
        <Divr/><div style={{textAlign:'right',fontSize:19,fontWeight:900,color:tCol(user.trustScore)}}>Score: {user.trustScore}/100 — {tLbl(user.trustScore)}</div>
        <p style={{fontSize:13,color:C.muted,marginTop:6,lineHeight:1.6}}>Your score is calculated from your payment record above. Paying on time each round is what raises it.</p>
      </>:<p style={{fontSize:14,color:C.sub,lineHeight:1.65}}>You are <strong style={{color:C.text}}>New</strong> — no payments recorded yet, so there is no score to show. It will appear after your first contribution rounds.</p>}
    </div>
  </div>
}

function MyGroupsSec({groups:storeGroups,userId}:any) {
  const {data,isLoading,isError,error,refetch,isFetching}=useGroups()
  const groups=data??storeGroups
  return <div>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:18}}>Groups Joined</h2>
    {isLoading&&groups.length===0&&[0,1].map(i=><div key={i} style={{marginBottom:9}}><Skeleton h={90} r={12}/></div>)}
    {!isLoading&&isError&&groups.length===0&&<ErrorState title="Could not load your groups" message={error instanceof Error?error.message:undefined} onRetry={()=>refetch()} retrying={isFetching}/>}
    {!isLoading&&!isError&&groups.length===0&&<div style={{color:C.muted,fontSize:14,padding:'20px 0'}}>No groups yet</div>}
    {groups.map((g:any)=>{
      const me=g.members?.find((m:any)=>m.userId===userId); const aM=g.members?.filter((m:any)=>m.status==='active'&&!m.waitlist)??[]
      const stC=g.cycleStatus==='active'?C.green:g.cycleStatus==='filling'?C.gold:C.muted
      return <div key={g.id} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:18,marginBottom:12}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:12}}>
          <div style={{display:'flex',alignItems:'center',gap:10}}><span style={{fontSize:24}}>{g.emoji}</span><div><div style={{fontSize:15,fontWeight:900,color:C.text,fontFamily:FD}}>{g.name}</div><div style={{fontSize:13.5,color:C.sub}}>Position #{me?.position??'—'}</div></div></div>
          <Tag c={stC}>{g.cycleStatus}</Tag>
        </div>
        <div className="stat-grid" style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:9,marginBottom:g.cycleStatus==='active'?11:0}}>
          {[{l:'Contribution',v:fmts(g.amount)},{l:'Pot',v:fmts(g.amount*Math.max(0,aM.length-1))},{l:'Frequency',v:g.frequency}].map((s:any)=><div key={s.l} style={{textAlign:'center',background:C.sf,borderRadius:8,padding:'8px 5px'}}><div style={{fontSize:9.5,color:C.muted,textTransform:'uppercase',letterSpacing:'.06em'}}>{s.l}</div><div style={{fontSize:13.5,fontWeight:800,color:C.text,marginTop:2}}>{s.v}</div></div>)}
        </div>
        {g.cycleStatus==='active'&&<><Bar val={g.currentRound} max={aM.length} color={C.teal}/><div style={{fontSize:13,color:C.muted,marginTop:4}}>Round {g.currentRound}/{aM.length}</div></>}
      </div>
    })}
  </div>
}

function AccountSec() {
  const logout=useLogout()
  const supportEmail=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.NEXT_PUBLIC_SUPPORT_EMAIL??'')&&!(process.env.NEXT_PUBLIC_SUPPORT_EMAIL??'').includes('example.')?process.env.NEXT_PUBLIC_SUPPORT_EMAIL:undefined
  return <div style={{maxWidth:520}}>
    <h2 style={{fontSize:21,fontWeight:900,color:C.text,fontFamily:FD,marginBottom:18}}>Account &amp; Support</h2>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:20,marginBottom:14}}>
      <div style={{fontSize:14,fontWeight:800,color:C.text,marginBottom:8}}>Support</div>
      <p style={{fontSize:14,color:C.sub,lineHeight:1.7}}>Use the <Link href="/support" style={{color:C.teal,fontWeight:800}}>support form</Link> — every case gets a case number, and support replies to the phone or email you give, aiming within 2 working days. For a death, incapacity or serious dispute, pick your group in the form so it is frozen while support reviews.{supportEmail?<> You can also email <a href={`mailto:${supportEmail}`} style={{color:C.teal,fontWeight:700}}>{supportEmail}</a>.</>:null} Include your group name and any payment reference.</p>
      <div style={{display:'flex',gap:14,marginTop:12,fontSize:14}}>
        <Link href="/rules" style={{color:C.teal,fontWeight:700}}>Susu Rules</Link>
        <Link href="/support" style={{color:C.teal,fontWeight:700}}>Support page</Link>
        <Link href="/privacy" style={{color:C.teal,fontWeight:700}}>Privacy</Link>
        <Link href="/terms" style={{color:C.teal,fontWeight:700}}>Terms</Link>
      </div>
    </div>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:20,marginBottom:14}}>
      <div style={{fontSize:14,fontWeight:800,color:C.text,marginBottom:8}}>Your data &amp; account deletion</div>
      <p style={{fontSize:14,color:C.sub,lineHeight:1.7,marginBottom:8}}>Self-service data export and account deletion are not available in the app yet — there is no button here that would actually do it. Request either on the <Link href="/support" style={{color:C.teal,fontWeight:800}}>support form</Link> (type: My data / deletion) and keep the case number you are given.{supportEmail?<> Or email <a href={`mailto:${supportEmail}`} style={{color:C.teal,fontWeight:700}}>{supportEmail}</a>.</>:null}</p>
      <p style={{fontSize:13.5,color:C.muted,lineHeight:1.65}}>Note: records of contributions, payouts and debts in groups you took part in may need to be kept for the other members&apos; records even after an account is closed.</p>
    </div>
    <Btn v="danger" full onClick={logout}>Log out</Btn>
  </div>
}


function AddPMModal({onClose}:{onClose():void}) {
  const {mutate:add,isPending}=useAddPaymentMethod()
  const [type,setType]=useState<'momo'|'bank'>('momo'); const [prov,setProv]=useState('MTN MoMo'); const [num,setNum]=useState(''); const [label,setLabel]=useState(''); const [isDef,setDef]=useState(false)
  const MOMO=['MTN MoMo','Vodafone Cash','AirtelTigo Money']; const BANKS=['GCB Bank','Ecobank Ghana','Stanbic Bank','Fidelity Bank','Access Bank','UBA Ghana']
  const [pmErr,setPmErr]=useState('')
  const save=()=>{ if(!num.trim())return; const national=type==='momo'?normalizeGhanaPhone(num):null; if(type==='momo'&&!national){setPmErr('Enter a valid Ghana MoMo number, e.g. 024 000 0000');return} setPmErr(''); const sendNum=national?`+233${national}`:num.trim(); add({type,provider:prov,number:sendNum,label:label||(type==='momo'?`${prov} · ${sendNum.slice(-4)}`:`${prov} · ****${sendNum.slice(-4)}`),isDefault:isDef},{onSuccess:()=>onClose(),onError:(e:Error)=>setPmErr(e.message||'Could not save this payment method. Nothing was saved — please try again.')}) }
  return <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.88)',zIndex:600,display:'flex',alignItems:'center',justifyContent:'center',padding:16,backdropFilter:'blur(5px)'}} onClick={onClose}>
    <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:20,maxWidth:440,width:'100%',padding:24}} onClick={e=>e.stopPropagation()}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:20}}><div style={{fontSize:18,fontWeight:900,color:C.text,fontFamily:FD}}>Add Payment Method</div><button onClick={onClose} aria-label="Close dialog" style={{background:'none',border:'none',color:C.muted,cursor:'pointer',fontSize:26,lineHeight:1,width:48,height:48}}>×</button></div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:9,marginBottom:14}}>
        {[{id:'momo',i:'📱',l:'Mobile Money'},{id:'bank',i:'🏦',l:'Bank Transfer'}].map(m=><div key={m.id} onClick={()=>setType(m.id as any)} style={{background:type===m.id?`${C.teal}10`:C.sf,border:`2px solid ${type===m.id?C.teal:C.border}`,borderRadius:10,padding:'11px 9px',textAlign:'center',cursor:'pointer'}}><div style={{fontSize:22,marginBottom:4}}>{m.i}</div><div style={{fontSize:14,fontWeight:700,color:C.text}}>{m.l}</div></div>)}
      </div>
      <div style={{marginBottom:11}}><Lbl>Provider</Lbl><Sel value={prov} onChange={setProv} options={(type==='momo'?MOMO:BANKS).map(b=>({v:b,l:b}))}/></div>
      <div style={{marginBottom:11}}><Lbl>{type==='momo'?'Ghana MoMo Number':'Account Number'}</Lbl><Inp value={num} onChange={setNum} placeholder={type==='momo'?'024 000 0000':'0000000000'} type={type==='momo'?'tel':'text'} ariaLabel={type==='momo'?'Ghana MoMo number':'Account number'} autoComplete={type==='momo'?'tel':'off'}/></div>
      <div style={{marginBottom:14}}><Lbl>Label (optional)</Lbl><Inp value={label} onChange={setLabel} placeholder="e.g. My MTN Number"/></div>
      <div onClick={()=>setDef(p=>!p)} style={{display:'flex',alignItems:'center',gap:9,marginBottom:16,cursor:'pointer'}}><div style={{width:19,height:19,borderRadius:5,border:`2px solid ${isDef?C.teal:C.border}`,background:isDef?C.teal:'transparent',display:'flex',alignItems:'center',justifyContent:'center',fontSize:13}}>{isDef&&'✓'}</div><span style={{fontSize:14,color:C.sub}}>Set as default payment method</span></div>
      {pmErr&&<div role="alert" style={{color:C.red,fontSize:14,marginBottom:12}}>{pmErr}</div>}
      <Btn full loading={isPending} disabled={!num.trim()} onClick={save} icon="✓">Save Method</Btn>
    </div>
  </div>
}
