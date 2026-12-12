'use client'
// src/components/ui/index.tsx — all UI atoms
import { forwardRef, useEffect, Component, type ReactNode, type CSSProperties } from 'react'
import { useStore, useToasts } from '@/store'
import { useMarkNotifRead } from '@/hooks'

const C = {
  bg:'#07090f',sf:'#0c0f1c',card:'#111827',border:'#1e2a3a',borderHi:'#2a3a52',
  teal:'#00c9a7',tealD:'#003d32',gold:'#f5a623',green:'#22d17a',greenD:'#052e1a',
  red:'#ff4d6d',redD:'#3d0010',orange:'#ff8c42',blue:'#4d9fff',purple:'#a78bfa',
  text:'#e8ecff',sub:'#7a8aaa',muted:'#94a8cc',
}
const FD = "'Playfair Display',Georgia,serif"

// ── Avatar ────────────────────────────────────────────────
const tCol = (s:number) => s>=85?C.green:s>=65?C.gold:C.red
export function Avatar({ initials, size=40, score, premium, src }:{ initials:string;size?:number;score?:number;premium?:boolean;src?:string }) {
  const col=score!=null?tCol(score):C.teal, r=(size-4)/2, circ=2*Math.PI*r, dash=score!=null?(score/100)*circ:0
  return (
    <div style={{position:'relative',flexShrink:0,width:size,height:size}}>
      {score!=null&&<svg width={size} height={size} style={{position:'absolute',inset:0,transform:'rotate(-90deg)'}}>
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={C.muted} strokeWidth={2.5}/>
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={col} strokeWidth={2.5} strokeDasharray={`${dash} ${circ}`} strokeLinecap="round" style={{transition:'stroke-dasharray .6s'}}/>
      </svg>}
      <div style={{position:'absolute',inset:score!=null?3:0,borderRadius:'50%',background:src?undefined:`radial-gradient(circle at 35% 35%,${col}25,${col}08)`,border:score==null?`1.5px solid ${col}50`:'none',display:'flex',alignItems:'center',justifyContent:'center',fontSize:(size-(score!=null?8:0))*.32,fontWeight:900,color:col,fontFamily:"'JetBrains Mono',monospace",overflow:'hidden'}}>
        {src?<img src={src} alt={initials} style={{width:'100%',height:'100%',objectFit:'cover'}}/>:initials}
      </div>
      {premium&&<div style={{position:'absolute',bottom:-1,right:-1,width:Math.max(14,size*.32),height:Math.max(14,size*.32),borderRadius:'50%',background:C.gold,border:`2px solid ${C.bg}`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:Math.max(7,size*.14),fontWeight:900}}>★</div>}
    </div>
  )
}

// ── Bar ───────────────────────────────────────────────────
export function Bar({ val, max, color=C.teal, h=5 }:{ val:number;max:number;color?:string;h?:number }) {
  const p=Math.min(100,Math.max(0,max>0?(val/max)*100:0))
  return <div style={{background:`${C.muted}55`,borderRadius:99,height:h,overflow:'hidden',flexShrink:0}}><div style={{width:`${p}%`,height:'100%',borderRadius:99,background:`linear-gradient(90deg,${color},${color}bb)`,transition:'width .6s ease',boxShadow:p>10?`0 0 8px ${color}44`:'none'}}/></div>
}

// ── Tag ───────────────────────────────────────────────────
export function Tag({ children, c=C.muted, sm }:{ children:ReactNode;c?:string;sm?:boolean }) {
  return <span style={{padding:sm?'1px 6px':'3px 10px',borderRadius:20,fontSize:sm?9.5:11,fontWeight:700,background:`${c}1e`,color:c,border:`1px solid ${c}30`,textTransform:'uppercase',letterSpacing:'.06em',whiteSpace:'nowrap',flexShrink:0,display:'inline-flex',alignItems:'center'}}>{children}</span>
}

// ── Lbl ───────────────────────────────────────────────────
export function Lbl({ children, req, htmlFor }:{ children:ReactNode;req?:boolean;htmlFor?:string }) {
  const style={fontSize:11,color:C.sub,textTransform:'uppercase' as const,letterSpacing:'.08em',marginBottom:5,fontWeight:700,display:'block'}
  const inner=<>{children}{req&&<span style={{color:C.red,marginLeft:3}} aria-hidden="true">*</span>}</>
  return htmlFor ? <label htmlFor={htmlFor} style={style}>{inner}</label> : <div style={style}>{inner}</div>
}

// ── Inp ───────────────────────────────────────────────────
export const Inp = forwardRef<HTMLInputElement,{value:string;onChange(v:string):void;placeholder?:string;type?:string;prefix?:ReactNode;suffix?:ReactNode;disabled?:boolean;style?:CSSProperties;autoFocus?:boolean;onKeyDown?:React.KeyboardEventHandler<HTMLInputElement>;ariaLabel?:string;autoComplete?:string;id?:string;inputMode?:React.HTMLAttributes<HTMLInputElement>['inputMode']}>(
  ({ value,onChange,placeholder,type='text',prefix,suffix,disabled,style:sx={},autoFocus,onKeyDown,ariaLabel,autoComplete,id,inputMode },ref) => (
    <div style={{display:'flex',alignItems:'center',background:C.sf,border:`1.5px solid ${C.border}`,borderRadius:10,overflow:'hidden',...sx}}>
      {prefix&&<span style={{padding:'0 11px',fontSize:13,color:C.sub,borderRight:`1px solid ${C.border}`,lineHeight:'41px',whiteSpace:'nowrap'}}>{prefix}</span>}
      <input ref={ref} id={id} aria-label={ariaLabel} autoComplete={autoComplete} inputMode={inputMode} type={type} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus} onKeyDown={onKeyDown}
        style={{flex:1,background:'transparent',border:'none',padding:'10px 12px',color:C.text,fontSize:16,outline:'none',width:'100%',minWidth:0}}/>
      {suffix&&<span style={{padding:'0 11px',fontSize:12,color:C.sub,borderLeft:`1px solid ${C.border}`,lineHeight:'41px',whiteSpace:'nowrap'}}>{suffix}</span>}
    </div>
  )
)
Inp.displayName='Inp'

// ── Sel ───────────────────────────────────────────────────
export function Sel({ value,onChange,options,style:sx={},ariaLabel,id }:{ value:string;onChange(v:string):void;options:{v:string;l:string}[];style?:CSSProperties;ariaLabel?:string;id?:string }) {
  return <select id={id} aria-label={ariaLabel} value={value} onChange={e=>onChange(e.target.value)} style={{width:'100%',background:C.sf,border:`1.5px solid ${C.border}`,borderRadius:10,padding:'10px 12px',color:C.text,fontSize:16,outline:'none',...sx}}>
    {options.map(o=><option key={o.v} value={o.v}>{o.l}</option>)}
  </select>
}

// ── Btn ───────────────────────────────────────────────────
const VS:Record<string,any> = {
  primary:{bg:`linear-gradient(135deg,${C.teal},#009e85)`,  color:C.bg,     border:'none'},
  gold:   {bg:`linear-gradient(135deg,${C.gold},${C.orange})`,color:'#1a0800',border:'none'},
  ghost:  {bg:'transparent',                                 color:C.sub,    border:`1.5px solid ${C.border}`},
  danger: {bg:`${C.red}18`,                                  color:C.red,    border:`1.5px solid ${C.red}35`},
  green:  {bg:`linear-gradient(135deg,${C.green},#1ab85f)`,  color:'#001a0d',border:'none'},
  premium:{bg:`linear-gradient(135deg,${C.gold},#e07800)`,   color:'#1a0800',border:'none',shadow:`0 0 20px ${C.gold}40`},
  outline:{bg:'transparent',                                 color:C.teal,   border:`1.5px solid ${C.teal}50`},
}
export function Btn({ children,onClick,v='primary',sm,full,disabled,loading,icon,style:sx={},type='button',ariaLabel }:{ children?:ReactNode;onClick?():void;v?:keyof typeof VS;sm?:boolean;full?:boolean;disabled?:boolean;loading?:boolean;icon?:ReactNode;style?:CSSProperties;type?:'button'|'submit';ariaLabel?:string }) {
  const s=VS[v]??VS.primary
  return <button type={type} aria-label={ariaLabel} aria-busy={loading||undefined} onClick={disabled||loading?undefined:onClick} disabled={disabled||loading}
    style={{...s,boxShadow:s.shadow??'none',display:'flex',alignItems:'center',justifyContent:'center',gap:5,borderRadius:10,padding:sm?'6px 13px':'11px 20px',fontSize:sm?12:14,fontWeight:800,cursor:disabled||loading?'not-allowed':'pointer',width:full?'100%':undefined,opacity:disabled?.4:1,fontFamily:"'Plus Jakarta Sans',sans-serif",transition:'transform .12s',letterSpacing:'.01em',...sx}}
    onMouseEnter={e=>{if(!disabled&&!loading)(e.currentTarget as HTMLElement).style.transform='translateY(-1px) scale(1.01)'}}
    onMouseLeave={e=>{(e.currentTarget as HTMLElement).style.transform='none'}}>
    {loading?<span style={{display:'flex',gap:3}}>{[0,1,2].map(i=><span key={i} style={{width:5,height:5,borderRadius:'50%',background:'currentColor',animation:`pulse .8s ${i*.2}s infinite`}}/>)}</span>:<>{icon&&<span style={{fontSize:sm?12:15}}>{icon}</span>}{children}</>}
  </button>
}

// ── Divr ──────────────────────────────────────────────────
export function Divr({ label }:{ label?:string }) {
  return <div style={{display:'flex',alignItems:'center',gap:10,margin:'14px 0'}}><div style={{flex:1,height:1,background:C.border}}/>{label&&<span style={{fontSize:10.5,color:C.muted,textTransform:'uppercase',letterSpacing:'.08em'}}>{label}</span>}<div style={{flex:1,height:1,background:C.border}}/></div>
}

// ── Spin ──────────────────────────────────────────────────
export function Spin({ size=28,color=C.teal }:{ size?:number;color?:string }) {
  return <div style={{width:size,height:size,border:`2.5px solid ${C.border}`,borderTop:`2.5px solid ${color}`,borderRadius:'50%',animation:'spin .7s linear infinite',margin:'0 auto',flexShrink:0}}/>
}

// ── Skeleton ──────────────────────────────────────────────
export function Skeleton({ w='100%',h=16,r=8 }:{ w?:string|number;h?:number;r?:number }) {
  return <div aria-hidden="true" style={{width:w,height:h,borderRadius:r,background:`linear-gradient(90deg,${C.muted} 25%,${C.border} 50%,${C.muted} 75%)`,backgroundSize:'200% 100%',animation:'shimmer 1.5s infinite'}}/>
}

// ── Modal ─────────────────────────────────────────────────
export function Modal({ title,sub,onClose,children,width=480 }:{ title?:string;sub?:string;onClose():void;children:ReactNode;width?:number }) {
  useEffect(()=>{
    const prev=document.body.style.overflow; document.body.style.overflow='hidden'
    const onKey=(e:KeyboardEvent)=>{ if(e.key==='Escape') onClose() }
    document.addEventListener('keydown',onKey)
    return()=>{ document.body.style.overflow=prev; document.removeEventListener('keydown',onKey) }
  },[onClose])
  return <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.88)',zIndex:600,display:'flex',alignItems:'center',justifyContent:'center',padding:16,backdropFilter:'blur(5px)',animation:'fadeIn .15s ease'}} onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-label={title} style={{background:C.card,border:`1px solid ${C.borderHi}`,borderRadius:20,maxWidth:width,width:'100%',maxHeight:'90vh',overflowY:'auto',boxShadow:'0 40px 100px rgba(0,0,0,.85)',animation:'fadeUp .22s ease'}} onClick={e=>e.stopPropagation()}>
      {(title||sub)&&<div style={{padding:'22px 24px 0'}}><div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:20}}>
        <div>{title&&<div style={{fontSize:18,fontWeight:900,color:C.text,fontFamily:FD,letterSpacing:'-.02em'}}>{title}</div>}{sub&&<div style={{fontSize:12,color:C.sub,marginTop:3}}>{sub}</div>}</div>
        <button onClick={onClose} aria-label="Close dialog" style={{background:'none',border:'none',color:C.muted,cursor:'pointer',fontSize:26,lineHeight:1,padding:'0 0 0 14px',marginTop:-4}}>×</button>
      </div></div>}
      <div style={{padding:title?'0 24px 24px':'24px'}}>{children}</div>
    </div>
  </div>
}

// ── ErrorBoundary ─────────────────────────────────────────
export class ErrorBoundary extends Component<{children:ReactNode;fallback?:ReactNode},{hasError:boolean;error?:Error}> {
  state={hasError:false,error:undefined as Error|undefined}
  static getDerivedStateFromError(e:Error){return{hasError:true,error:e}}
  componentDidCatch(e:Error,info:unknown){console.error('[ErrorBoundary]',e,info)}
  render(){
    if(this.state.hasError) return this.props.fallback||<div style={{padding:40,textAlign:'center'}}><div style={{fontSize:32,marginBottom:12}}>⚠️</div><div style={{fontSize:14,color:C.red,marginBottom:8}}>Something went wrong</div><div style={{fontSize:12,color:C.sub,marginBottom:16}}>{this.state.error?.message}</div><button onClick={()=>this.setState({hasError:false})} style={{fontSize:13,color:C.teal,background:'none',border:'none',cursor:'pointer'}}>Try again</button></div>
    return this.props.children
  }
}

// ── Toast ─────────────────────────────────────────────────
export function ToastContainer() {
  const toasts=useToasts(); const {removeToast}=useStore()
  return <>{toasts.map((t,idx)=>{
    const col=t.type==='success'?C.green:t.type==='error'?C.red:C.teal
    return <div key={t.id} role="status" onClick={()=>removeToast(t.id)} style={{position:'fixed',bottom:`${72+idx*58}px`,left:'50%',transform:'translateX(-50%)',zIndex:9999,background:C.card,border:`1.5px solid ${col}44`,borderRadius:14,padding:'11px 18px',display:'flex',alignItems:'center',gap:9,boxShadow:'0 10px 36px rgba(0,0,0,.6)',animation:'slideUp .22s ease',fontWeight:700,fontSize:13.5,color:C.text,maxWidth:320,width:'calc(100% - 40px)',cursor:'pointer',fontFamily:"'Plus Jakarta Sans',sans-serif"}}>
      <span style={{fontSize:16,color:col,flexShrink:0}}>{t.type==='success'?'✓':t.type==='error'?'✗':'ℹ'}</span>{t.msg}
    </div>
  })}</>
}

// ── NotificationPanel ─────────────────────────────────────
export function NotificationPanel({ onClose }:{ onClose():void }) {
  const notifications=useStore(s=>s.notifications); const {mutate:markRead}=useMarkNotifRead()
  const ICON:Record<string,string>={reminder:'🔔',payout:'💰',ai:'🤖',system:'ℹ',forfeit:'⚠',payment:'✓'}
  return <div style={{position:'absolute',right:0,top:42,width:320,background:C.card,border:`1px solid ${C.borderHi}`,borderRadius:16,boxShadow:'0 22px 55px rgba(0,0,0,.75)',zIndex:300,overflow:'hidden',animation:'fadeUp .18s ease'}}>
    <div style={{padding:'12px 16px',borderBottom:`1px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
      <span style={{fontSize:13.5,fontWeight:800,color:C.text}}>Notifications</span>
      {notifications.some(n=>!n.read)&&<button type="button" onClick={()=>{markRead('all');onClose()}} style={{background:'none',border:'none',fontSize:11.5,color:C.teal,cursor:'pointer',fontWeight:700,fontFamily:'inherit'}}>Mark all read</button>}
    </div>
    <div style={{maxHeight:360,overflowY:'auto'}}>
      {notifications.length===0&&<div style={{padding:'28px 16px',textAlign:'center',fontSize:13,color:C.muted}}>No notifications yet</div>}
      {notifications.map(n=><button type="button" key={n.id} onClick={()=>{markRead(n.id);onClose()}} style={{display:'block',width:'100%',textAlign:'left',fontFamily:'inherit',padding:'12px 16px',border:'none',borderBottom:`1px solid ${C.border}`,background:n.read?'transparent':`${C.teal}04`,cursor:'pointer'}} onMouseEnter={e=>(e.currentTarget as HTMLElement).style.background='#161e2e'} onMouseLeave={e=>(e.currentTarget as HTMLElement).style.background=n.read?'transparent':`${C.teal}04`}>
        <div style={{display:'flex',gap:9,alignItems:'flex-start'}}>
          <span style={{fontSize:15,lineHeight:1.4,flexShrink:0}}>{ICON[n.type]??'•'}</span>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:n.read?C.sub:C.text,marginBottom:2}}>{n.title}</div>
            <div style={{fontSize:12,color:C.muted,lineHeight:1.5,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{n.body}</div>
            <div style={{fontSize:10.5,color:C.muted,marginTop:3}}>{new Date(n.createdAt).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</div>
          </div>
          {!n.read&&<div style={{width:7,height:7,borderRadius:'50%',background:C.teal,flexShrink:0,marginTop:4}}/>}
        </div>
      </button>)}
    </div>
  </div>
}
// ── Aliases & Extras ──────────────────────────────────────
export const Spinner = Spin

export function Card({ children, style: sx = {}, onClick }: { children: ReactNode; style?: CSSProperties; onClick?: () => void }) {
  return (
    <div 
      onClick={onClick}
      style={{
        background: C.card,
        border: `1px solid ${C.border}`,
        borderRadius: 16,
        padding: 24,
        ...sx,
        cursor: onClick ? 'pointer' : 'default'
      }}
    >
      {children}
    </div>
  )
}
