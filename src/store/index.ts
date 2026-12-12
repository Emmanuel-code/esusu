'use client'
import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'
import type { AppStore, User, Group, Notification } from '@/types'

export const useStore = create<AppStore>()(
  devtools(
    persist(
      (set) => ({
        user:null, groups:[], notifications:[], toasts:[], isBooting:true,
        setUser:    (user)  => set({ user }),
        setBooting: (v)     => set({ isBooting: v }),
        reset:      ()      => set({ user:null, groups:[], notifications:[], toasts:[] }),
        setGroups:  (groups)=> set({ groups }),
        updateGroup:(group) => set(s=>({ groups: s.groups.map(g=>g.id===group.id?group:g) })),
        addGroup:   (group) => set(s=>({ groups: [group, ...s.groups] })),
        setNotifications: (notifications) => set({ notifications }),
        markRead: (id) => set(s=>({
          notifications: s.notifications.map(n=>(id==='all'||n.id===id)?{...n,read:true}:n)
        })),
        addNotification: (n) => set(s=>({ notifications: [n,...s.notifications] })),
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
