'use client'
import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'
import type { AppStore, User, Group, Notification } from '@/types'

export const useStore = create<AppStore>()(
  devtools(
    persist(
      (set) => ({
        user:null, groups:[], notifications:[], toasts:[], isBooting:true,
        // Shape guards: a malformed/offline response must never wipe
        // the signed-in user, groups or notifications already shown.
        setUser:    (user)  => { if (user === null || (typeof user === 'object' && (user as User).id)) set({ user }) },
        setBooting: (v)     => set({ isBooting: v }),
        reset:      ()      => set({ user:null, groups:[], notifications:[], toasts:[] }),
        setGroups:  (groups)=> { if (Array.isArray(groups)) set({ groups: groups.filter(g => g && g.id) }) },
        updateGroup:(group) => { if (group && group.id) set(s=>({ groups: s.groups.map(g=>g.id===group.id?group:g) })) },
        addGroup:   (group) => { if (group && group.id) set(s=>({ groups: [group, ...s.groups.filter(g=>g.id!==group.id)] })) },
        setNotifications: (notifications) => { if (Array.isArray(notifications)) set({ notifications: notifications.filter(n => n && n.id) }) },
        markRead: (id) => set(s=>({
          notifications: s.notifications.map(n=>(id==='all'||n.id===id)?{...n,read:true}:n)
        })),
        addNotification: (n) => { if (n && n.id) set(s=>({ notifications: [n,...s.notifications.filter(x=>x.id!==n.id)] })) },
        addToast: (msg, type='info') => {
          const id = Math.random().toString(36).slice(2)
          set(s=>({ toasts: [...s.toasts,{id,msg,type}] }))
          setTimeout(()=>set(s=>({ toasts: s.toasts.filter(t=>t.id!==id) })), 3500)
        },
        removeToast: (id) => set(s=>({ toasts: s.toasts.filter(t=>t.id!==id) })),
      }),
      { name:'susu-store', partialize:(s)=>({ user:s.user }) }
    ),
    { name:'SusuStore' }
  )
)

export const useUser          = () => useStore(s=>s.user)
export const useGroups        = () => useStore(s=>s.groups)
export const useNotifications = () => useStore(s=>s.notifications)
export const useUnreadCount   = () => useStore(s=>s.notifications.filter(n=>!n.read).length)
export const useToasts        = () => useStore(s=>s.toasts)
