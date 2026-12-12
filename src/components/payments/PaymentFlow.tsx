'use client'
// src/components/payments/PaymentFlow.tsx
import { useState, useEffect } from 'react'
import { Modal, Btn, Spin } from '@/components/ui'
import { useInitiatePayment, usePollPayment, usePaymentMethods } from '@/hooks'
import { openPaystackPopup } from '@/lib/api'
import { useStore } from '@/store'
import type { PaymentMethod } from '@/types'

const C = { sf:'#0c0f1c',card:'#111827',border:'#1e2a3a',teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',green:'#22d17a',greenD:'#052e1a',red:'#ff4d6d',orange:'#ff8c42',text:'#e8ecff',sub:'#7a8aaa',muted:'#2e3a4e' }
const FD = "'Playfair Display',Georgia,serif"
const FM = "'JetBrains Mono',monospace"
const MOMO  = ['MTN MoMo','Vodafone Cash','AirtelTigo Money','Orange Money','Wave']
const BANKS = ['GCB Bank','Ecobank Ghana','Stanbic Bank','Fidelity Bank','Access Bank','UBA Ghana']
const MCODES: Record<string,string> = { 'MTN MoMo':'mtn','Vodafone Cash':'vodafone','AirtelTigo Money':'tigo','Orange Money':'orange' }
const fmts = (n:number) => `GHS ${Number(n).toLocaleString('en-GH',{maximumFractionDigits:0})}`
type Step = 'method'|'processing'|'polling'|'done'|'failed'

export interface PaymentFlowProps { amount:number;type:string;purpose:string;groupId?:string;roundId?:string;memberId?:string;contributionId?:string;metadata?:Record<string,unknown>;onClose():void;onSuccess(ref:string):void }

export function PaymentFlow({ amount,type,purpose,groupId,roundId,memberId,contributionId,metadata,onClose,onSuccess }:PaymentFlowProps) {
  const { user }=useStore(); const { data:methods=[] }=usePaymentMethods(); const initiate=useInitiatePayment()
  const [step,setStep]=useState<Step>('method'); const [selPm,setSelPm]=useState(''); const [addNew,setAddNew]=useState(false)
  const [newType,setNewType]=useState<'momo'|'bank'>('momo'); const [newProv,setNewProv]=useState('MTN MoMo'); const [newNum,setNewNum]=useState(''); const [ref,setRef]=useState('')

  useEffect(()=>{ if(!selPm&&methods.length>0){ const d=methods.find((m:PaymentMethod)=>m.isDefault); setSelPm(d?.id??methods[0]?.id??'') } },[methods,selPm])
  const { data:statusData }=usePollPayment(ref,step==='polling')
  useEffect(()=>{ if(!statusData) return; if(statusData.status==='success') setStep('done'); if(statusData.status==='failed') setStep('failed') },[statusData])
  const pm=methods.find((m:PaymentMethod)=>m.id===selPm)

  const handlePay=async()=>{
    setStep('processing')
    const { data,error }=await initiate.mutateAsync({ amount,type,groupId,roundId,contributionId,memberId,paymentMethodId:selPm||'__new__',metadata:{ ...(metadata??{}),newMethod:addNew?{type:newType,provider:newProv,number:newNum}:undefined } })
    if(error||!data){ setStep('failed'); return }
    setRef(data.reference)
    openPaystackPopup({ key:process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY!,email:`${user?.id??'guest'}@susu.app`,amount,currency:'GHS',reference:data.reference,metadata:{transactionId:data.transactionId,...(metadata??{})},channels:pm?.type==='bank'?['bank_transfer']:['mobile_money'],...(pm?.type==='momo'?{mobileMoneyPhone:pm.number,mobileMoneyProvider:MCODES[pm.provider]??'mtn'}:addNew&&newType==='momo'?{mobileMoneyPhone:newNum,mobileMoneyProvider:MCODES[newProv]??'mtn'}:{}),onSuccess:()=>setStep('polling'),onClose:()=>setStep('polling') })
  }

  return <Modal title={step==='method'?'Pay':step==='done'?'':undefined} sub={step==='method'?`${purpose} · ${fmts(amount)}`:undefined} onClose={onClose}>
    {step==='method'&&<>
      {methods.length>0&&<div style={{marginBottom:14}}>
        <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:8,fontWeight:700}}>Saved Methods</div>
        {methods.map((m:PaymentMethod)=><div key={m.id} onClick={()=>{setSelPm(m.id);setAddNew(false)}} style={{display:'flex',alignItems:'center',gap:11,padding:'11px 13px',marginBottom:7,cursor:'pointer',background:selPm===m.id&&!addNew?`${C.teal}10`:C.sf,border:`2px solid ${selPm===m.id&&!addNew?C.teal:C.border}`,borderRadius:11,transition:'all .2s'}}>
          <span style={{fontSize:20}}>{m.type==='momo'?'📱':'🏦'}</span>
          <div style={{flex:1}}><div style={{fontSize:13.5,fontWeight:700,color:C.text}}>{m.provider}</div><div style={{fontSize:12,color:C.sub}}>{m.number}</div></div>
          {m.isDefault&&<span style={{fontSize:10,color:C.green,fontWeight:700,textTransform:'uppercase'}}>Default</span>}
        </div>)}
      </div>}
      <div onClick={()=>{setAddNew(true);setSelPm('')}} style={{padding:'10px 13px',borderRadius:11,cursor:'pointer',marginBottom:14,background:addNew?`${C.teal}10`:C.sf,border:`2px solid ${addNew?C.teal:C.border}`,transition:'all .2s'}}>
        <div style={{fontSize:13,fontWeight:700,color:addNew?C.teal:C.sub}}>+ Use a different number or account</div>
      </div>
      {addNew&&<div style={{background:C.sf,borderRadius:11,padding:14,marginBottom:14}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:10}}>
          {[{id:'momo',i:'📱',l:'Mobile Money'},{id:'bank',i:'🏦',l:'Bank Transfer'}].map(m=><div key={m.id} onClick={()=>setNewType(m.id as 'momo'|'bank')} style={{background:newType===m.id?`${C.teal}10`:C.card,border:`2px solid ${newType===m.id?C.teal:C.border}`,borderRadius:10,padding:'10px 8px',textAlign:'center',cursor:'pointer'}}><div style={{fontSize:22,marginBottom:3}}>{m.i}</div><div style={{fontSize:12,fontWeight:700,color:C.text}}>{m.l}</div></div>)}
        </div>
        <div style={{marginBottom:9}}>
          <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:5,fontWeight:700}}>Provider</div>
          <div style={{display:'flex',flexWrap:'wrap',gap:6}}>{(newType==='momo'?MOMO:BANKS).map(p=><div key={p} onClick={()=>setNewProv(p)} style={{padding:'5px 11px',borderRadius:20,fontSize:12,fontWeight:700,cursor:'pointer',background:newProv===p?`${C.gold}22`:C.card,border:`1.5px solid ${newProv===p?C.gold:C.border}`,color:newProv===p?C.gold:C.sub}}>{p}</div>)}</div>
        </div>
        <div style={{fontSize:11,color:C.muted,textTransform:'uppercase',letterSpacing:'.07em',marginBottom:5,fontWeight:700}}>{newType==='momo'?'MoMo Number':'Account Number'}</div>
        <input type={newType==='momo'?'tel':'text'} value={newNum} onChange={e=>setNewNum(e.target.value)} placeholder={newType==='momo'?'+233 24 000 0000':'0000000000'} style={{width:'100%',background:C.card,border:`1.5px solid ${C.border}`,borderRadius:10,padding:'10px 12px',color:C.text,fontSize:13.5,outline:'none'}}/>
      </div>}
      <div style={{background:C.sf,borderRadius:11,padding:'12px 15px',marginBottom:14,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <span style={{fontSize:13,color:C.sub}}>Amount</span>
        <span style={{fontSize:22,fontWeight:900,color:C.green,fontFamily:FD}}>{fmts(amount)}</span>
      </div>
      <div style={{fontSize:11,color:C.muted,textAlign:'center',marginBottom:13}}>Secure payment via Paystack · MoMo prompt sent to your phone</div>
      <Btn full onClick={handlePay} loading={initiate.isPending} disabled={!pm&&!(addNew&&newNum.trim())} icon="→">Pay {fmts(amount)}</Btn>
    </>}
    {step==='processing'&&<div style={{textAlign:'center',padding:'32px 0'}}><Spin size={50}/><div style={{fontSize:15,fontWeight:700,color:C.text,marginTop:22}}>Opening Paystack…</div><div style={{fontSize:13,color:C.sub,marginTop:5}}>A prompt will appear on your MoMo number</div></div>}
    {step==='polling'&&<div style={{textAlign:'center',padding:'32px 0'}}><Spin size={50}/><div style={{fontSize:15,fontWeight:700,color:C.text,marginTop:22}}>Confirming payment…</div><div style={{fontSize:13,color:C.sub,marginTop:5}}>Please wait — do not close this window</div>{ref&&<div style={{fontSize:11.5,color:C.muted,marginTop:10,fontFamily:FM}}>{ref}</div>}</div>}
    {step==='done'&&<div style={{textAlign:'center',padding:'14px 0'}}>
      <div style={{width:78,height:78,borderRadius:'50%',background:`${C.green}18`,border:`3px solid ${C.green}`,display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:34,marginBottom:20,animation:'popIn .4s ease'}}>✓</div>
      <div style={{fontSize:26,fontWeight:900,color:C.green,fontFamily:FD,marginBottom:6}}>{fmts(amount)} Confirmed!</div>
      <div style={{fontSize:13.5,color:C.sub,marginBottom:4}}>{purpose}</div>
      {ref&&<div style={{fontSize:11.5,color:C.muted,fontFamily:FM,marginBottom:22}}>{ref}</div>}
      <Btn full v="green" onClick={()=>{onSuccess(ref);onClose()}} icon="✓">Done</Btn>
    </div>}
    {step==='failed'&&<div style={{textAlign:'center',padding:'14px 0'}}>
      <div style={{width:78,height:78,borderRadius:'50%',background:`${C.red}18`,border:`3px solid ${C.red}`,display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:34,marginBottom:20}}>✗</div>
      <div style={{fontSize:22,fontWeight:900,color:C.red,fontFamily:FD,marginBottom:6}}>Payment Failed</div>
      <div style={{fontSize:13,color:C.sub,marginBottom:22}}>{purpose}</div>
      <div style={{display:'flex',gap:8}}><Btn v="ghost" full onClick={()=>{setStep('method');setRef('')}}>Try Again</Btn><Btn v="danger" full onClick={onClose}>Cancel</Btn></div>
    </div>}
  </Modal>
}
