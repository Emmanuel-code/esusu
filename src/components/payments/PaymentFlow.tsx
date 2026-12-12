'use client'
// src/components/payments/PaymentFlow.tsx
import { useState, useEffect } from 'react'
import { Modal, Btn, Spin } from '@/components/ui'
import { useInitiatePayment, usePollPayment, usePaymentMethods, normalizeGhanaPhone } from '@/hooks'
import { useStore } from '@/store'
import type { PaymentMethod } from '@/types'
import { chargeBreakdown, PAYSTACK_FEE_PERCENT } from '@/lib/failsafe'

const C = { sf:'#0c0f1c',card:'#111827',border:'#1e2a3a',teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',green:'#22d17a',greenD:'#052e1a',red:'#ff4d6d',orange:'#ff8c42',text:'#e8ecff',sub:'#7a8aaa',muted:'#94a8cc' }
const FD = "'Playfair Display',Georgia,serif"
const FM = "'JetBrains Mono',monospace"
const MOMO  = ['MTN MoMo','Vodafone Cash','AirtelTigo Money']
const BANKS = ['GCB Bank','Ecobank Ghana','Stanbic Bank','Fidelity Bank','Access Bank','UBA Ghana']
const MCODES: Record<string,string> = { 'MTN MoMo':'mtn','Vodafone Cash':'vodafone','AirtelTigo Money':'tigo' }
const fmt2 = (n:number) => `GH₵${Number(n).toFixed(2)}`
type Step = 'method'|'processing'|'redirecting'|'polling'|'done'|'failed'|'abandoned'

export interface PaymentFlowProps { amount:number;type:string;purpose:string;groupId?:string;roundId?:string;memberId?:string;contributionId?:string;debtId?:string;metadata?:Record<string,unknown>;onClose():void;onSuccess(ref:string):void }

export function PaymentFlow({ amount,type,purpose,groupId,roundId,memberId,contributionId,debtId,metadata,onClose,onSuccess }:PaymentFlowProps) {
  const { user }=useStore(); const { data:methods=[] }=usePaymentMethods(); const initiate=useInitiatePayment()
  const [step,setStep]=useState<Step>('method'); const [selPm,setSelPm]=useState(''); const [addNew,setAddNew]=useState(false)
  const [authUrl,setAuthUrl]=useState('')
  const [newType,setNewType]=useState<'momo'|'bank'>('momo'); const [newProv,setNewProv]=useState('MTN MoMo'); const [newNum,setNewNum]=useState(''); const [ref,setRef]=useState('')

  useEffect(()=>{ if(!selPm&&methods.length>0){ const d=methods.find((m:PaymentMethod)=>m.isDefault); setSelPm(d?.id??methods[0]?.id??'') } },[methods,selPm])
  const { data:statusData }=usePollPayment(ref,step==='polling')
  useEffect(()=>{ if(!statusData) return; if(statusData.status==='success') setStep('done'); if(statusData.status==='failed') setStep('failed') },[statusData])
  const pm=methods.find((m:PaymentMethod)=>m.id===selPm)
  const breakdown=chargeBreakdown(amount,type)
  const canPay=!!pm||(addNew&&!!newNum.trim())

  const [payErr,setPayErr]=useState('')
  const handlePay=async()=>{
    const national = addNew&&newType==='momo' ? normalizeGhanaPhone(newNum) : null
    if(addNew&&newType==='momo'&&!national){ setPayErr('Enter a valid Ghana MoMo number, e.g. 024 000 0000'); return }
    setPayErr('')
    const sendNum = national ? `+233${national}` : newNum
    setStep('processing')
    const { data,error }=await initiate.mutateAsync({ amount,type,groupId,roundId,contributionId,memberId,debtId,paymentMethodId:selPm||'__new__',metadata:{ ...(metadata??{}),newMethod:addNew?{type:newType,provider:newProv,number:sendNum}:undefined } })
    if(error||!data){ setPayErr(String(error??'Payment could not be started. Please try again.')); setStep('method'); return }
    setRef(data.reference)
    // Server already initialized this reference with Paystack: redirect to
    // its authorization URL. Never also open an inline popup for it.
    if(data.authorizationUrl){
      setAuthUrl(data.authorizationUrl)
      setStep('redirecting')
      window.location.href=data.authorizationUrl
      return
    }
    setStep('polling')
  }
  // Polling fallback timeout: stop and say so honestly instead of spinning.
  useEffect(()=>{
    if(step!=='polling') return
    const t=setTimeout(()=>setStep('abandoned'),90000)
    return ()=>clearTimeout(t)
  },[step])

  return <Modal title={step==='method'?'Pay':step==='done'?'':undefined} sub={step==='method'?`${purpose} · ${fmt2(breakdown.total)} total`:undefined} onClose={onClose}>
    {step==='method'&&<>
      {methods.length>0&&<div style={{marginBottom:14}}>
        <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:8,fontWeight:700}}>Saved Methods</div>
        {methods.map((m:PaymentMethod)=><button type="button" aria-pressed={selPm===m.id&&!addNew} key={m.id} onClick={()=>{setSelPm(m.id);setAddNew(false)}} style={{display:'flex',alignItems:'center',gap:11,padding:'11px 13px',marginBottom:7,cursor:'pointer',minHeight:48,background:selPm===m.id&&!addNew?`${C.teal}10`:C.sf,border:`2px solid ${selPm===m.id&&!addNew?C.teal:C.border}`,borderRadius:11,transition:'all .2s',width:'100%',textAlign:'left',fontFamily:'inherit'}}>
          <span style={{fontSize:20}}>{m.type==='momo'?'📱':'🏦'}</span>
          <div style={{flex:1}}><div style={{fontSize:13.5,fontWeight:700,color:C.text}}>{m.provider}</div><div style={{fontSize:12,color:C.sub}}>{m.number}</div></div>
          {m.isDefault&&<span style={{fontSize:10,color:C.green,fontWeight:700,textTransform:'uppercase'}}>Default</span>}
        </button>)}
      </div>}
      <button type="button" aria-pressed={addNew} onClick={()=>{setAddNew(true);setSelPm('')}} style={{padding:'10px 13px',borderRadius:11,cursor:'pointer',marginBottom:14,minHeight:48,background:addNew?`${C.teal}10`:C.sf,border:`2px solid ${addNew?C.teal:C.border}`,transition:'all .2s',width:'100%',textAlign:'left',fontFamily:'inherit'}}>
        <span style={{fontSize:13,fontWeight:700,color:addNew?C.teal:C.sub}}>+ Use a different number or account</span>
      </button>
      {addNew&&<div style={{background:C.sf,borderRadius:11,padding:14,marginBottom:14}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:10}}>
          {[{id:'momo',i:'📱',l:'Mobile Money'},{id:'bank',i:'🏦',l:'Bank Transfer'}].map(m=><div key={m.id} onClick={()=>setNewType(m.id as 'momo'|'bank')} style={{background:newType===m.id?`${C.teal}10`:C.card,border:`2px solid ${newType===m.id?C.teal:C.border}`,borderRadius:10,padding:'10px 8px',textAlign:'center',cursor:'pointer',minHeight:48}}><div style={{fontSize:22,marginBottom:3}}>{m.i}</div><div style={{fontSize:12,fontWeight:700,color:C.text}}>{m.l}</div></div>)}
        </div>
        <div style={{marginBottom:9}}>
          <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:5,fontWeight:700}}>Provider</div>
          <div style={{display:'flex',flexWrap:'wrap',gap:6}}>{(newType==='momo'?MOMO:BANKS).map(p=><div key={p} onClick={()=>setNewProv(p)} style={{padding:'5px 11px',borderRadius:20,minHeight:48,display:'inline-flex',alignItems:'center',fontSize:12,fontWeight:700,cursor:'pointer',background:newProv===p?`${C.gold}22`:C.card,border:`1.5px solid ${newProv===p?C.gold:C.border}`,color:newProv===p?C.gold:C.sub}}>{p}</div>)}</div>
        </div>
        <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:5,fontWeight:700}}>{newType==='momo'?'MoMo Number':'Account Number'}</div>
        <input type={newType==='momo'?'tel':'text'} value={newNum} onChange={e=>setNewNum(e.target.value)} placeholder={newType==='momo'?'024 000 0000':'0000000000'} aria-label={newType==='momo'?'Ghana MoMo number':'Account number'} autoComplete={newType==='momo'?'tel':'off'} style={{width:'100%',background:C.card,border:`1.5px solid ${C.border}`,borderRadius:10,padding:'10px 12px',color:C.text,fontSize:16,outline:'none',minHeight:48,boxSizing:'border-box'}}/>
      </div>}
      {(()=>{ const fee=breakdown.paymentFee; const total=breakdown.total; return <div style={{background:C.sf,borderRadius:11,padding:'12px 15px',marginBottom:14}}>
        <div style={{display:'flex',justifyContent:'space-between',fontSize:13,color:C.sub,marginBottom:5}}><span>{type==='premium'?'Premium (all-in)':'Amount'}</span><span>{fmt2(amount)}</span></div>
        {fee>0&&<div style={{display:'flex',justifyContent:'space-between',fontSize:13,color:C.sub,marginBottom:5}}><span>Payment fee (Paystack {PAYSTACK_FEE_PERCENT}%, grossed up)</span><span>{fmt2(fee)}</span></div>}
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',borderTop:`1px solid ${C.border}`,paddingTop:8}}><span style={{fontSize:13,color:C.text,fontWeight:700}}>Total to pay</span><span style={{fontSize:22,fontWeight:900,color:C.green,fontFamily:FD}}>{fmt2(total)}</span></div>
        {fee>0&&<div style={{fontSize:11,color:C.muted,marginTop:6}}>The fee goes to Paystack. It is grossed up so your {fmt2(amount)} counts in full after Paystack takes its cut of the total — the pot is never shorted by it.</div>}
      </div> })()}
      <div style={{fontSize:11,color:C.muted,textAlign:'center',marginBottom:13}}>Secure payment via Paystack · You will be redirected to Paystack to approve</div>
      {payErr&&<div role="alert" style={{color:C.red,fontSize:12.5,marginBottom:12}}>{payErr}</div>}
      {!canPay&&<div style={{fontSize:12.5,color:C.orange,textAlign:'center',marginBottom:10}}>{methods.length>0?'Choose a saved method above, or tap “Use a different number or account” and enter a number, to enable payment.':'Tap “Use a different number or account” above and enter your MoMo or account number to enable payment.'}</div>}
      <Btn style={{minHeight:48}} full onClick={handlePay} loading={initiate.isPending} disabled={!canPay} icon="→">Pay {fmt2(breakdown.total)}</Btn>
    </>}
    {step==='processing'&&<div style={{textAlign:'center',padding:'32px 0'}}><Spin size={50}/><div style={{fontSize:15,fontWeight:700,color:C.text,marginTop:22}}>Starting payment…</div><div style={{fontSize:13,color:C.sub,marginTop:5}}>Preparing your Paystack checkout</div></div>}
    {step==='redirecting'&&<div style={{textAlign:'center',padding:'32px 0'}}><Spin size={50}/><div style={{fontSize:15,fontWeight:700,color:C.text,marginTop:22}}>Redirecting to Paystack…</div><div style={{fontSize:13,color:C.sub,marginTop:5}}>Approve the payment there. You will be brought back here afterwards.</div>{authUrl&&<div style={{marginTop:16}}><a href={authUrl} style={{color:C.teal,fontWeight:700,fontSize:13}}>Tap here if you are not redirected</a></div>}{ref&&<div style={{fontSize:11.5,color:C.muted,marginTop:10,fontFamily:FM}}>{ref}</div>}</div>}
    {step==='abandoned'&&<div style={{textAlign:'center',padding:'14px 0'}}>
      <div style={{fontSize:22,fontWeight:900,color:C.orange,fontFamily:FD,marginBottom:8}}>No confirmation yet</div>
      <div style={{fontSize:13,color:C.sub,lineHeight:1.65,marginBottom:8}}>We have not received confirmation for this payment. <strong style={{color:C.text}}>Do not pay again yet.</strong> If money left your account, keep the reference below and check your group again in a few minutes — confirmed payments are applied automatically.</div>
      {ref&&<div style={{fontSize:11.5,color:C.muted,fontFamily:FM,marginBottom:20}}>Reference: {ref}</div>}
      <Btn style={{minHeight:48}} full v="ghost" onClick={onClose}>Close</Btn>
    </div>}
    {step==='polling'&&<div style={{textAlign:'center',padding:'32px 0'}}><Spin size={50}/><div style={{fontSize:15,fontWeight:700,color:C.text,marginTop:22}}>Confirming payment…</div><div style={{fontSize:13,color:C.sub,marginTop:5}}>Please wait — do not close this window</div>{ref&&<div style={{fontSize:11.5,color:C.muted,marginTop:10,fontFamily:FM}}>{ref}</div>}</div>}
    {step==='done'&&<div style={{textAlign:'center',padding:'14px 0'}}>
      <div style={{width:78,height:78,borderRadius:'50%',background:`${C.green}18`,border:`3px solid ${C.green}`,display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:34,marginBottom:20,animation:'popIn .4s ease'}}>✓</div>
      <div style={{fontSize:26,fontWeight:900,color:C.green,fontFamily:FD,marginBottom:6}}>{fmt2(amount)} Confirmed!</div>
      <div style={{fontSize:13.5,color:C.sub,marginBottom:4}}>{purpose}</div>
      {ref&&<div style={{fontSize:11.5,color:C.muted,fontFamily:FM,marginBottom:22}}>{ref}</div>}
      <Btn style={{minHeight:48}} full v="green" onClick={()=>{onSuccess(ref);onClose()}} icon="✓">Done</Btn>
    </div>}
    {step==='failed'&&<div style={{textAlign:'center',padding:'14px 0'}}>
      <div style={{width:78,height:78,borderRadius:'50%',background:`${C.red}18`,border:`3px solid ${C.red}`,display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:34,marginBottom:20}}>✗</div>
      <div style={{fontSize:22,fontWeight:900,color:C.red,fontFamily:FD,marginBottom:6}}>Payment Failed</div>
      <div style={{fontSize:13,color:C.sub,marginBottom:22}}>{purpose}</div>
      <div style={{display:'flex',gap:8}}><Btn style={{minHeight:48}} v="ghost" full onClick={()=>{setStep('method');setRef('')}}>Try Again</Btn><Btn style={{minHeight:48}} v="danger" full onClick={onClose}>Cancel</Btn></div>
    </div>}
  </Modal>
}
