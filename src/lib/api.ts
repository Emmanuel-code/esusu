import axios, { type AxiosInstance, type AxiosError } from 'axios'
import type { ApiResponse, AuthResponse, Group, User, Notification, PaymentMethod, Transaction, PaystackInitResponse } from '@/types'

const BASE = process.env.NEXT_PUBLIC_APP_URL ?? ''
const KEY  = 'susu_token'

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
    if (err.response?.status === 401) {
      token.clear()
      if (typeof window!=='undefined') window.location.href = '/auth'
    }
    return Promise.reject(err)
  }
)

async function req<T>(method:'GET'|'POST'|'PATCH'|'DELETE', path:string, body?:unknown) {
  try {
    const r = await http.request<ApiResponse<T>>({ method, url:path, data:body })
    return { data:r.data.data, error:null }
  } catch(e) {
    const ax = e as AxiosError<ApiResponse>
    return { data:null as T|null, error:ax.response?.data?.error ?? ax.message ?? 'Request failed' }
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
  completeRound:  (gid:string, rid:string)    => post(`/api/groups/${gid}/complete-round`, { roundId:rid }),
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
  submitId: async (file: File, docType: string, idNumber: string) => {
    const fd = new FormData(); fd.append('file', file); fd.append('docType', docType); fd.append('idNumber', idNumber)
    try {
      const r = await http.post<ApiResponse<{ status: string }>>('/api/users/verify-id', fd, {
        headers: { 'Content-Type': 'multipart/form-data' }
      })
      return { data: r.data.data, error: null }
    } catch (e) {
      const ax = e as AxiosError<ApiResponse>
      return { data: null, error: ax.response?.data?.error ?? 'Submission failed' }
    }
  },
  notifications: ()           => get<Notification[]>('/api/users/notifications'),
  debts:         ()           => get<any[]>('/api/users/debts'),
  markRead:      (id:string)  => patch(`/api/users/notifications/${id}/read`, {}),
  markAllRead:   ()           => patch('/api/users/notifications/read-all', {}),
  uploadAvatar: async (file:File) => {
    const fd = new FormData(); fd.append('file', file)
    try {
      const r = await http.post<ApiResponse<{ url:string }>>('/api/users/upload-avatar', fd, {
        headers:{ 'Content-Type':'multipart/form-data' }
      })
      return { data:r.data.data, error:null }
    } catch(e) {
      const ax = e as AxiosError<ApiResponse>
      return { data:null, error:ax.response?.data?.error ?? 'Upload failed' }
    }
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
