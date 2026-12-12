import axios, { type AxiosInstance, type AxiosError } from 'axios'
import type { ApiResponse, AuthResponse, Group, User, Notification, PaymentMethod, Transaction, PaystackInitResponse } from '@/types'
import { useStore } from '@/store'

const BASE = process.env.NEXT_PUBLIC_APP_URL ?? ''
const KEY  = 'susu_token'

export const OFFLINE_MSG = 'Could not reach eSusu. Check your connection and try again — nothing was saved.'
export const BAD_SHAPE_MSG = 'eSusu sent back something unexpected (you may be offline, or the service is down). Nothing was changed — please try again.'

/** Clear every local trace of the session: token, middleware cookie,
 *  and the persisted user in the zustand store. Used on 401 so an
 *  expired token cannot lock the user in a redirect loop. */
export function clearSession() {
  if (typeof window === 'undefined') return
  try { localStorage.removeItem(KEY) } catch {}
  try { localStorage.removeItem('susu-store') } catch {}
  document.cookie = 'susu_token=; path=/; max-age=0; SameSite=Lax'
  // Reset the in-memory store too (the store imports nothing from
  // here, so there is no cycle).
  try { useStore.getState().reset() } catch {}
}

const PUBLIC_PATHS = ['/', '/auth', '/support', '/privacy', '/terms', '/rules', '/invite', '/join', '/offline']
let redirectingToAuth = false
function handle401(hadToken: boolean) {
  clearSession()
  if (typeof window === 'undefined' || redirectingToAuth) return
  const path = window.location.pathname
  // A 401 on the sign-in screen itself (wrong password/code) or on a
  // public page must never redirect — that is the lockout loop. Only
  // bounce an expired session out of the signed-in app, once.
  if (!hadToken) return
  if (PUBLIC_PATHS.some(p => path === p || path.startsWith(p + '/'))) return
  redirectingToAuth = true
  window.location.href = '/auth?expired=1'
}

export const adminApi = {
  overview:    () => get<{ totalUsers: number; activeGroups: number; pendingVerifications: number; totalLiquidity: number; recentLogs: any[] }>('/api/admin/overview'),
  listPending: () => get<User[]>('/api/admin/pending-verifications'),
  verifyUser:  (d: { userId: string; status: 'verified' | 'rejected'; note?: string }) => post('/api/admin/verify-user', d),
  fraud:       () => get<{ flags:any[]; holds:any[]; auditLog:any[] }>('/api/admin/fraud'),
  fraudAction: (d:unknown) => post('/api/admin/fraud', d),
  ledgerCorrection: (d:unknown) => post('/api/admin/ledger-correction', d),
}

export const token = {
  get:   (): string|null => typeof window!=='undefined' ? localStorage.getItem(KEY) : null,
  set:   (v:string)      => typeof window!=='undefined' && localStorage.setItem(KEY,v),
  clear: ()              => typeof window!=='undefined' && localStorage.removeItem(KEY),
}

const http: AxiosInstance = axios.create({ baseURL:BASE, timeout:30000 })

http.interceptors.request.use(cfg => {
  const t = token.get()
  if (t) cfg.headers.Authorization = `Bearer ${t}`
  return cfg
})

http.interceptors.response.use(
  r => r,
  (err: AxiosError<ApiResponse>) => {
    if (err.response?.status === 401) handle401(!!token.get())
    return Promise.reject(err)
  }
)

/** Validate the {data,error} envelope. A non-JSON body (offline
 *  fallback page, proxy error page, captive portal), a missing
 *  envelope, an error field on a 2xx, or null/undefined data are all
 *  ERRORS — never a successful empty result. Callers must not wipe
 *  user/groups/notifications on the back of one of these. */
function parseEnvelope<T>(payload: unknown): { data: T | null; error: string | null } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return { data: null, error: BAD_SHAPE_MSG }
  const env = payload as Partial<ApiResponse<T>>
  if (!('data' in env) && !('error' in env))
    return { data: null, error: BAD_SHAPE_MSG }
  if (env.error) return { data: null, error: String(env.error) }
  if (env.data === undefined || env.data === null)
    return { data: null, error: BAD_SHAPE_MSG }
  return { data: env.data as T, error: null }
}

function errorFromAxios<T>(e: unknown, fallback: string): { data: T | null; error: string } {
  const ax = e as AxiosError<ApiResponse>
  if (!ax.response) return { data: null, error: OFFLINE_MSG } // network / timeout / offline
  const serverError = (ax.response.data as ApiResponse | undefined)?.error
  if (typeof serverError === 'string' && serverError) return { data: null, error: serverError }
  return { data: null, error: `${fallback} (error ${ax.response.status}). Please try again.` }
}

/** Throw on an error/malformed result. Mutation wrappers use this so
 *  React Query onSuccess (and its success toast) can never fire for a
 *  request the server actually rejected. */
export function unwrap<T>(res: { data: T | null; error: string | null }, fallback = 'Request failed'): T {
  if (res.error) throw new Error(res.error)
  if (res.data === undefined || res.data === null) throw new Error(fallback)
  return res.data
}

async function req<T>(method:'GET'|'POST'|'PATCH'|'DELETE', path:string, body?:unknown) {
  try {
    const r = await http.request<ApiResponse<T>>({ method, url:path, data:body })
    return parseEnvelope<T>(r.data)
  } catch(e) {
    return errorFromAxios<T>(e, 'Request failed')
  }
}

async function upload<T>(path: string, fd: FormData, fallback: string) {
  try {
    const r = await http.post<ApiResponse<T>>(path, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
    return parseEnvelope<T>(r.data)
  } catch (e) {
    return errorFromAxios<T>(e, fallback)
  }
}

export const get    = <T>(p:string)             => req<T>('GET',p)
export const post   = <T>(p:string,b:unknown)   => req<T>('POST',p,b)
export const patch  = <T>(p:string,b:unknown)   => req<T>('PATCH',p,b)
export const del    = <T>(p:string)             => req<T>('DELETE',p)

export const authApi = {
  sendOtp:   (phone:string, cc:string)                      => post('/api/auth/send-otp',    { phone, countryCode:cc }),
  verifyOtp: (phone:string, cc:string, code:string)         => post<AuthResponse>('/api/auth/verify-otp', { phone, countryCode:cc, code }),
  login:     (email:string, password:string)                => post<AuthResponse>('/api/auth/login', { email, password }),
  signup:    (email:string, password:string, name:string)   => post<AuthResponse>('/api/auth/signup', { email, password, name }),
  linkPhone: (phone:string, cc:string, code:string)         => post<AuthResponse>('/api/auth/link-phone', { phone, countryCode:cc, code }),
}

export const groupsApi = {
  list:           ()                          => get<Group[]>('/api/groups'),
  get:            (id:string)                 => get<Group>(`/api/groups/${id}`),
  create:         (d:unknown)                 => post<Group>('/api/groups', d),
  invite:         (gid:string, d:unknown)     => post(`/api/groups/${gid}/invite`, d),
  exit:           (gid:string, d:unknown)     => post(`/api/groups/${gid}/exit`, d),
  markPaid:       (gid:string, d:unknown)     => post(`/api/groups/${gid}/mark-paid`, d),
  promoteWaitlist:(gid:string, mid:string)    => post(`/api/groups/${gid}/promote`, { memberId:mid }),
  completeRound:  (gid:string, rid:string, opts?:Record<string,unknown>) => post(`/api/groups/${gid}/complete-round`, { roundId:rid, ...(opts ?? {}) }),
  joinByCode:     (code:string, acceptedRulesVersion:number) => post('/api/groups/join', { inviteCode:code, acceptedRulesVersion }),
  requestGuarantor:(gid:string, d:unknown)     => post(`/api/groups/${gid}/guarantor`, d),
  respondGuarantor:(gid:string, d:unknown)     => post(`/api/groups/${gid}/guarantor/respond`, d),
  editRules:      (gid:string, d:unknown)      => req('PATCH', `/api/groups/${gid}/rules`, d),
  acceptRules:    (gid:string, v:number)       => post(`/api/groups/${gid}/rules/accept`, { acceptedRulesVersion:v }),
}

export const paymentsApi = {
  initiate:     (d:unknown)   => post<PaystackInitResponse>('/api/payments/initiate', d),
  status:       (ref:string)  => get<{ status:string }>(`/api/payments/status/${ref}`),
  withdrawEarly:(d:unknown)   => post<{ transactionId:string;reference:string;amount:number;available:number }>('/api/payments/withdraw', d),
  history:      (gid?:string) => get<Transaction[]>(`/api/payments/history${gid?`?groupId=${gid}`:''}`) ,
  getMethods:   ()            => get<PaymentMethod[]>('/api/users/payment-methods'),
  addMethod:    (d:unknown)   => post<PaymentMethod>('/api/users/payment-methods', d),
  deleteMethod: (id:string)   => del(`/api/users/payment-methods/${id}`),
}

export const aiApi = {
  chat: (messages:unknown[], context?:unknown) =>
    post<{ reply:string }>('/api/ai', { messages, context }),
}

export const usersApi = {
  profile:       ()           => get<User>('/api/users/profile'),
  updateProfile: (d:unknown)  => patch<User>('/api/users/profile', d),
  submitId: (file: File, docType: string, idNumber: string) => {
    const fd = new FormData(); fd.append('file', file); fd.append('docType', docType); fd.append('idNumber', idNumber)
    return upload<{ status: string }>('/api/users/verify-id', fd, 'Submission failed')
  },
  notifications: ()           => get<Notification[]>('/api/users/notifications'),
  debts:         ()           => get<any[]>('/api/users/debts'),
  markRead:      (id:string)  => patch(`/api/users/notifications/${id}/read`, {}),
  markAllRead:   ()           => patch('/api/users/notifications/read-all', {}),
  uploadAvatar: (file:File) => {
    const fd = new FormData(); fd.append('file', file)
    return upload<{ url:string }>('/api/users/upload-avatar', fd, 'Upload failed')
  },
}

// ── Paystack inline popup ─────────────────────────────────
export function openPaystackPopup(opts:{
  key:string; email:string; amount:number; currency:string
  reference:string; metadata:Record<string,unknown>
  channels?:string[]; mobileMoneyPhone?:string; mobileMoneyProvider?:string
  onSuccess:(ref:string)=>void; onClose:()=>void
}) {
  if (typeof window==='undefined') return
  const Pop = (window as any).PaystackPop
  if (!Pop) {
    // Script may not have loaded yet — retry once after 800ms
    setTimeout(()=>openPaystackPopup(opts), 800)
    return
  }
  const handler = Pop.setup({
    key:      opts.key,
    email:    opts.email,
    amount:   Math.round(opts.amount * 100),
    currency: opts.currency,
    ref:      opts.reference,
    metadata: opts.metadata,
    channels: opts.channels ?? ['mobile_money','bank_transfer'],
    ...(opts.mobileMoneyPhone ? {
      mobile_money:{ phone:opts.mobileMoneyPhone, provider:opts.mobileMoneyProvider ?? 'mtn' }
    } : {}),
    callback: (res:{ reference:string }) => opts.onSuccess(res.reference),
    onClose:  opts.onClose,
  })
  handler.openIframe()
}
