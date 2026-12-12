'use client'
import { useState } from 'react'; import Link from 'next/link'
import { useGroups } from '@/hooks'; import { useUser } from '@/store'
import { Tag, Btn, Skeleton } from '@/components/ui'; import { CreateGroupModal } from '@/components/groups'
const C={text:'#e8ecff',sub:'#7a8aaa',muted:'#2e3a4e',card:'#111827',border:'#1e2a3a',tealD:'#003d32',teal:'#00c9a7',green:'#22d17a',gold:'#f5a623'}
const FD="'Playfair Display',Georgia,serif"
export default function GroupsPage() {
  const user=useUser()!; const {data:groups=[],isLoading}=useGroups(); const [show,setShow]=useState(false)
  return (<div style={{padding:'20px 18px',maxWidth:900,margin:'0 auto'}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:20}}>
      <h1 style={{fontSize:22,fontWeight:900,color:C.text,fontFamily:FD,margin:0}}>All Groups</h1>
      <Btn sm onClick={()=>setShow(true)} icon="+">New Group</Btn>
    </div>
    {isLoading&&[0,1,2].map(i=><div key={i} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:15,marginBottom:11}}><div style={{display:'flex',gap:11,alignItems:'center'}}><Skeleton w={36} h={36} r={8}/><div style={{flex:1}}><Skeleton h={13}/><div style={{marginTop:5}}><Skeleton w="50%" h={11}/></div></div><Skeleton w={70} h={22} r={20}/></div></div>)}
    {!isLoading&&groups.length===0&&<div style={{textAlign:'center',padding:40,color:C.muted}}><div style={{fontSize:36,marginBottom:12}}>👥</div><div style={{fontSize:15,color:C.sub,marginBottom:16}}>No groups yet</div><Btn onClick={()=>setShow(true)}>Create your first group</Btn></div>}
    {groups.map(g=>{
      const me=g.members?.find(m=>m.userId===user.id); const aM=g.members?.filter(m=>m.status==='active'&&!m.waitlist)??[]
      const stC=g.cycleStatus==='active'?C.green:g.cycleStatus==='filling'?C.gold:C.muted
      return <Link key={g.id} href={`/groups/${g.id}`} style={{textDecoration:'none',display:'block'}}>
        <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:15,marginBottom:11,cursor:'pointer',transition:'all .15s'}} onMouseEnter={e=>{const el=e.currentTarget as HTMLElement;el.style.borderColor=C.tealD;el.style.transform='translateY(-1px)'}} onMouseLeave={e=>{const el=e.currentTarget as HTMLElement;el.style.borderColor=C.border;el.style.transform='none'}}>
          <div style={{display:'flex',alignItems:'center',gap:10}}><span style={{fontSize:26}}>{g.emoji}</span>
            <div style={{flex:1}}><div style={{fontSize:14.5,fontWeight:900,color:C.text}}>{g.name}</div><div style={{fontSize:12,color:C.sub}}>{g.frequency} · GHS {g.amount}/round · {aM.length}/{g.maxMembers}</div></div>
            <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:4}}><Tag c={stC}>{g.cycleStatus}</Tag>{me&&<span style={{fontSize:11,color:C.muted}}>Pos #{me.position}</span>}</div>
          </div>
        </div>
      </Link>
    })}
    {show&&<CreateGroupModal onClose={()=>setShow(false)}/>}
  </div>)
}
