import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { authApi, groupsApi, paymentsApi, usersApi, token, aiApi, adminApi } from '@/lib/api'
import { useStore } from '@/store'
import type { User, Notification, PaymentMethod, Transaction } from '@/types'
 
export const QK = {
  groups: ['groups'] as const,
  group: (id: string) => ['groups', id] as const,
  profile: ['profile'] as const,
  notifications: ['notifications'] as const,
  payMethods: ['payment-methods'] as const,
  txHistory: (gid?: string) => ['transactions', gid ?? 'all'] as const,
  payStatus: (ref: string) => ['pay-status', ref] as const,
  pendingVerifications: ['admin', 'pending-verifications'] as const,
  adminOverview: ['admin', 'overview'] as const,
}


// ── Token cookie (middleware page-gate reads susu_token cookie) ──
export function setTokenCookie(v: string) {
  if (typeof document === 'undefined') return
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `susu_token=${encodeURIComponent(v)}; path=/; max-age=${60*60*24*7}; SameSite=Lax${secure}`
}
export function clearTokenCookie() {
  if (typeof document === 'undefined') return
  document.cookie = 'susu_token=; path=/; max-age=0; SameSite=Lax'
}
/** Copy cookie token (e.g. set by /auth/callback) into localStorage for Bearer calls. */
export function syncTokenFromCookie(): string | null {
  if (typeof document === 'undefined') return null
  const existing = token.get()
  if (existing) { setTokenCookie(existing); return existing }
  const m = document.cookie.match(/(?:^|; )susu_token=([^;]*)/)
  if (m?.[1]) { const v = decodeURIComponent(m[1]); token.set(v); return v }
  return null
}
export function storeAuthToken(v: string) { token.set(v); setTokenCookie(v) }

/** Ghana phone: strip +233 / 233 / trunk 0, return 9 national digits or null. */
export function normalizeGhanaPhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '')
  if (d.startsWith('233')) d = d.slice(3)
  if (d.startsWith('0')) d = d.slice(1)
  return /^\d{9}$/.test(d) ? d : null
}
export const GHANA_CC = '+233'

export function useLogout() {
  const qc = useQueryClient()
  return () => {
    token.clear(); clearTokenCookie()
    useStore.getState().reset()
    qc.clear()
    if (typeof window !== 'undefined') window.location.href = '/auth'
  }
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: async (email: string) => {
      const sb = createClient()
      const { error } = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/reset-password`,
      })
      if (error) throw error
      return { sent: true }
    },
  })
}

// ── Auth ──────────────────────────────────────────────────
export function useSendOtp() {
  return useMutation({
    mutationFn: ({ phone, cc }: { phone: string; cc: string }) => authApi.sendOtp(phone, cc),
  })
}

export function useVerifyOtp() {
  const { setUser } = useStore(); const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ phone, cc, code }: { phone: string; cc: string; code: string }) => authApi.verifyOtp(phone, cc, code),
    onSuccess: (res) => {
      if (res.data?.accessToken) { storeAuthToken(res.data.accessToken); setUser(res.data.user); qc.invalidateQueries({ queryKey: QK.profile }) }
    },
  })
}

export function useLogin() {
  const { setUser } = useStore(); const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => authApi.login(email, password),
    onSuccess: (res) => {
      if (res.data) { storeAuthToken(res.data.accessToken); setUser(res.data.user); qc.invalidateQueries({ queryKey: QK.profile }) }
    },
  })
}

export function useSignup() {
  const { setUser } = useStore(); const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ email, password, name }: { email: string; password: string; name: string }) => authApi.signup(email, password, name),
    onSuccess: (res) => {
      if (res.data) { storeAuthToken(res.data.accessToken); setUser(res.data.user); qc.invalidateQueries({ queryKey: QK.profile }) }
    },
  })
}

export function useGoogleLogin() {
  const { addToast } = useStore()
  return useMutation({
    mutationFn: async (invite?: string | null) => {
      const sb = createClient()
      const { data, error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback${invite ? `?invite=${invite}` : ''}`,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      })
      if (error) throw error
      return data
    },
    onError: (e: any) => addToast(e.message || 'Google login failed', 'error'),
  })
}

export function useLinkPhone() {
  const { setUser, addToast } = useStore(); const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ phone, cc, code }: { phone: string; cc: string; code: string }) => authApi.linkPhone(phone, cc, code),
    onSuccess: (res) => {
      if (res.data) { const at=(res.data as any).accessToken; if (at) storeAuthToken(at); setUser(res.data.user); qc.invalidateQueries({ queryKey: QK.profile }); addToast('Phone number linked!', 'success') }
    },
    onError: (e: any) => useStore.getState().addToast(e.message || 'Linking failed', 'error'),
  })
}

// ── Profile ───────────────────────────────────────────────
export function useProfile() {
  const { setUser } = useStore()
  return useQuery({
    queryKey: QK.profile,
    queryFn: async () => {
      const { data, error } = await usersApi.profile()
      if (error) throw new Error(error)
      setUser(data!); return data!
    },
    staleTime: 5 * 60 * 1000,
    enabled: !!token.get(),
    retry: (count, err: any) => count < 1 && !String(err?.message ?? '').includes('401'),
    refetchOnWindowFocus: false,
  })
}

export function useUpdateProfile() {
  const qc = useQueryClient(); const { setUser, addToast } = useStore()
  return useMutation({
    mutationFn: (d: { name?: string; avatarUrl?: string }) => usersApi.updateProfile(d),
    onSuccess: (res) => { if (res.data) { setUser(res.data); qc.invalidateQueries({ queryKey: QK.profile }) } addToast('Profile updated', 'success') },
    onError: () => useStore.getState().addToast('Update failed', 'error'),
  })
}

export function useSubmitId() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: { file: File; docType: string; idNumber: string }) => usersApi.submitId(d.file, d.docType, d.idNumber),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.profile }); addToast('ID submitted for review', 'success') },
    onError: (e: any) => useStore.getState().addToast(e.message || 'Submission failed', 'error'),
  })
}

export function useUploadAvatar() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (file: File) => usersApi.uploadAvatar(file),
    onSuccess: (res) => { if (res.data?.url) { usersApi.updateProfile({ avatarUrl: res.data.url }); qc.invalidateQueries({ queryKey: QK.profile }) } addToast('Photo updated', 'success') },
    onError: () => useStore.getState().addToast('Upload failed', 'error'),
  })
}


// Backend payload aliases: accept members/groupMembers, user/users,
// contributions/roundContributions, logs/groupLogs; derive paidThisRound.
export function normalizeGroup(raw: any): any {
  if (!raw) return raw
  const rounds = (raw.rounds ?? []).map((r: any) => ({
    ...r,
    contributions: r.contributions ?? r.roundContributions ?? [],
  }))
  const current = rounds.find((r: any) => r.roundNumber === raw.currentRound)
  const members = (raw.members ?? raw.groupMembers ?? []).map((m: any) => {
    const contrib = current?.contributions?.find((c: any) => c.memberId === m.id)
    const withdrawals = m.withdrawals ?? rounds.flatMap((r: any) =>
      (r.earlyWithdrawals ?? []).filter((w: any) => w.memberId === m.id))
    return {
      ...m,
      user: m.user ?? m.users ?? undefined,
      paidThisRound: m.paidThisRound ?? (contrib ? Number(contrib.amountPaid) : 0),
      isExempt: m.isExempt ?? contrib?.isExempt ?? false,
      withdrawals,
    }
  })
  return { ...raw, members, rounds, logs: raw.logs ?? raw.groupLogs ?? [] }
}

// ── Groups ────────────────────────────────────────────────
export function useGroups() {
  const { setGroups } = useStore()
  return useQuery({
    queryKey: QK.groups,
    queryFn: async () => {
      const { data, error } = await groupsApi.list()
      if (error) throw new Error(error)
      const gs=(data! as any[]).map(normalizeGroup); setGroups(gs); return gs
    },
    staleTime: 30000, refetchInterval: 60000, enabled: !!token.get(),
  })
}

export function useGroup(id: string) {
  const { updateGroup } = useStore()
  return useQuery({
    queryKey: QK.group(id),
    queryFn: async () => {
      const { data, error } = await groupsApi.get(id)
      if (error) throw new Error(error)
      const g=normalizeGroup(data!); updateGroup(g); return g
    },
    staleTime: 15000, enabled: !!id && !!token.get(),
  })
}

export function useCreateGroup() {
  const qc = useQueryClient(); const { addGroup, addToast } = useStore()
  return useMutation({
    mutationFn: (d: unknown) => groupsApi.create(d),
    onSuccess: (res) => { if (res.data) { addGroup(res.data); qc.invalidateQueries({ queryKey: QK.groups }) } addToast('Group created', 'success') },
    onError: (e: Error) => useStore.getState().addToast(e.message || 'Failed to create group', 'error'),
  })
}

export function useInviteMember(groupId: string) {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: unknown) => groupsApi.invite(groupId, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.group(groupId) }); addToast('Member invited', 'success') },
    onError: (e: Error) => useStore.getState().addToast(e.message || 'Invite failed', 'error'),
  })
}

export function useExitMember(groupId: string) {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: unknown) => groupsApi.exit(groupId, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.group(groupId) }); qc.invalidateQueries({ queryKey: QK.groups }); addToast('Exit processed', 'success') },
    onError: (e: Error) => useStore.getState().addToast(e.message || 'Exit failed', 'error'),
  })
}

export function useMarkPaid(groupId: string) {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: unknown) => groupsApi.markPaid(groupId, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.group(groupId) }); addToast('Marked as paid', 'success') },
    onError: () => useStore.getState().addToast('Failed', 'error'),
  })
}

export function useCompleteRound(groupId: string) {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (roundId: string) => groupsApi.completeRound(groupId, roundId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.group(groupId) }); qc.invalidateQueries({ queryKey: QK.groups }); addToast('Round completed', 'success') },
    onError: (e: Error) => useStore.getState().addToast(e.message || 'Failed', 'error'),
  })
}

export function usePromoteWaitlist(groupId: string) {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (memberId: string) => groupsApi.promoteWaitlist(groupId, memberId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.group(groupId) }); addToast('Member promoted', 'success') },
    onError: () => useStore.getState().addToast('Failed', 'error'),
  })
}

export function useJoinByCode() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: async (d: { code: string; acceptedRulesVersion: number }) => { const res = await groupsApi.joinByCode(d.code, d.acceptedRulesVersion); if (res.error) throw new Error(res.error); return res },
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.groups }); addToast('Joined group!', 'success') },
    onError: (e: Error) => useStore.getState().addToast(e.message || 'Invalid invite code', 'error'),
  })
}

// ── Payments ──────────────────────────────────────────────
export function useInitiatePayment() {
  const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: unknown) => paymentsApi.initiate(d),
    onError: (e: Error) => addToast(e.message || 'Payment failed', 'error'),
  })
}

export function usePollPayment(reference: string, enabled: boolean) {
  return useQuery({
    queryKey: QK.payStatus(reference),
    queryFn: async () => { const { data } = await paymentsApi.status(reference); return data! },
    enabled: enabled && !!reference,
    refetchInterval: (q) => {
      const s = q.state.data?.status
      return (s === 'success' || s === 'failed') ? false : 3000
    },
    staleTime: 0, retry: false,
  })
}

export function useWithdrawEarly() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: async (d: { groupId: string; roundId: string; memberId: string; amount: number; note?: string; paymentMethodId: string }) => {
      const res = await paymentsApi.withdrawEarly(d)
      if (res.error || !res.data) throw new Error(res.error ?? 'Withdrawal failed. Please try again.')
      return res.data
    },
    onSuccess: (_, vars) => { qc.invalidateQueries({ queryKey: QK.group(vars.groupId) }); qc.invalidateQueries({ queryKey: QK.txHistory(vars.groupId) }) },
    onError: (e: Error) => useStore.getState().addToast(e.message || 'Withdrawal failed', 'error'),
  })
}

export function usePaymentMethods() {
  return useQuery({
    queryKey: QK.payMethods,
    queryFn: async () => { const { data, error } = await paymentsApi.getMethods(); if (error) throw new Error(error); return data! },
    staleTime: 5 * 60 * 1000, enabled: !!token.get(),
  })
}

export function useAddPaymentMethod() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: unknown) => paymentsApi.addMethod(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.payMethods }); addToast('Payment method added', 'success') },
    onError: () => useStore.getState().addToast('Failed to add', 'error'),
  })
}

export function useDeletePaymentMethod() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (id: string) => paymentsApi.deleteMethod(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK.payMethods }); addToast('Removed', 'success') },
  })
}

export function useTxHistory(groupId?: string) {
  return useQuery({
    queryKey: QK.txHistory(groupId),
    queryFn: async () => { const { data, error } = await paymentsApi.history(groupId); if (error) throw new Error(error); return data! },
    staleTime: 60000, enabled: !!token.get(),
  })
}

// ── Notifications ─────────────────────────────────────────
export function useNotificationsQuery() {
  const { setNotifications } = useStore()
  return useQuery({
    queryKey: QK.notifications,
    queryFn: async () => { const { data, error } = await usersApi.notifications(); if (error) throw new Error(error); setNotifications(data!); return data! },
    staleTime: 30000,
    refetchInterval: (q) => token.get() && !q.state.error ? 30000 : false,
    enabled: !!token.get(),
    retry: 0, refetchOnWindowFocus: false,
  })
}

export function useMarkNotifRead() {
  const qc = useQueryClient(); const { markRead } = useStore()
  return useMutation({
    mutationFn: async (id: string | 'all') => {
      markRead(id)
      if (id === 'all') return usersApi.markAllRead()
      return usersApi.markRead(id)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: QK.notifications }),
  })
}

// ── AI ────────────────────────────────────────────────────
export function useAiChat() {
  return useMutation({
    mutationFn: ({ messages, context }: { messages: unknown[]; context?: unknown }) => aiApi.chat(messages, context),
  })
}

// ── Admin ────────────────────────────────────────────────
export function usePendingVerifications() {
  return useQuery({
    queryKey: QK.pendingVerifications,
    queryFn: async () => {
      const { data, error } = await adminApi.listPending()
      if (error) throw new Error(error)
      return data!
    },
    staleTime: 60000,
  })
}

export function useAdminOverview() {
  return useQuery({
    queryKey: QK.adminOverview,
    queryFn: async () => {
      const { data, error } = await adminApi.overview()
      if (error) throw new Error(error)
      return data!
    },
    refetchInterval: 30000,
  })
}

export function useAdminVerifyUser() {
  const qc = useQueryClient(); const { addToast } = useStore()
  return useMutation({
    mutationFn: (d: { userId: string; status: 'verified' | 'rejected'; note?: string }) => adminApi.verifyUser(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.pendingVerifications })
      addToast('Status updated', 'success')
    },
    onError: (e: any) => addToast(e.message || 'Update failed', 'error'),
  })
}

// ── Realtime subscriptions ────────────────────────────────
export function useGroupRealtime(groupId: string) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!groupId) return
    const sb = createClient()
    const invalidate = () => qc.invalidateQueries({ queryKey: QK.group(groupId) })
    const ch1 = sb.channel(`gm-${groupId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members', filter: `group_id=eq.${groupId}` }, invalidate)
      .subscribe()
    const ch2 = sb.channel(`rc-${groupId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'round_contributions' }, invalidate)
      .subscribe()
    const ch3 = sb.channel(`gl-${groupId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_logs', filter: `group_id=eq.${groupId}` }, invalidate)
      .subscribe()
    return () => { 
      sb.removeChannel(ch1); 
      sb.removeChannel(ch2); 
      sb.removeChannel(ch3) 
    }
  }, [groupId, qc])
}

export function useTransactionRealtime(groupId: string) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!groupId) return
    const sb = createClient()
    const ch = sb.channel(`tx-${groupId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'transactions', filter: `group_id=eq.${groupId}` }, (p) => {
        const s = (p.new as any).status
        if (s === 'success' || s === 'failed') {
          qc.invalidateQueries({ queryKey: QK.group(groupId) })
          qc.invalidateQueries({ queryKey: QK.groups })
          qc.invalidateQueries({ queryKey: QK.txHistory(groupId) })
        }
      })
      .subscribe()
    return () => { sb.removeChannel(ch) }
  }, [groupId, qc])
}

export function useNotifRealtime(userId: string) {
  const qc = useQueryClient(); const { addNotification, addToast } = useStore()
  useEffect(() => {
    if (!userId) return
    const sb = createClient()
    const ch = sb.channel(`notif-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (p) => {
        const notif = p.new as Notification
        addNotification(notif)
        addToast(notif.title, 'info') // Toast when it arrives real-time!
        qc.invalidateQueries({ queryKey: QK.notifications })
      })
      .subscribe()
    return () => { sb.removeChannel(ch) }
  }, [userId, qc, addNotification, addToast])
}

// ── Presence / Activity Heartbeat ─────────────────────────
export function usePresence() {
  useEffect(() => {
    if (!token.get()) return
    const update = () => usersApi.updateProfile({ last_seen_at: new Date().toISOString() })
    update() // initial
    const iv = setInterval(update, 5 * 60 * 1000) // 5 min pulse
    return () => clearInterval(iv)
  }, [])
}
