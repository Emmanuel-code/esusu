export type VerifStatus  = 'unverified'|'pending'|'verified'|'rejected'
export type CycleStatus  = 'filling'|'active'|'complete'|'paused'
export type MemberStatus = 'active'|'forfeit'|'exited'|'waitlist'|'suspended'|'pending_payment'
export type TxType       = 'contribution'|'withdrawal'|'collateral'|'late_fee'|'refund'|'payout'|'premium'|'debt_repayment'|'guarantor_charge'|'collateral_seize'|'ledger_correction'|'upfront'
export type TxStatus     = 'pending'|'processing'|'success'|'failed'|'refunded'
export type FreqType     = 'daily'|'weekly'|'biweekly'|'monthly'
export type NotifType    = 'reminder'|'payout'|'ai'|'system'|'forfeit'|'payment'
export type LogType      = 'start'|'payout'|'contribution'|'withdrawal'|'forfeit'|'join'|'exit'|'premium'|'info'|'late_fee'|'waitlist'

export interface User {
  id: string
  name: string
  email: string | null
  phone: string | null
  avatarUrl: string | null
  trustScore: number
  isPremium: boolean
  totalContributed: number
  totalCollected: number
  totalPayments: number
  onTimePayments: number
  roundsCompleted: number
  streak: number
  verificationStatus: VerifStatus
  isAdmin: boolean
  premiumExpiresAt?: string
  lastSeenAt?: string
  createdAt: string
}


export interface PaymentMethod {
  id:string;userId:string;type:'momo'|'bank';provider:string
  number:string;label:string;isDefault:boolean
  paystackAuthorizationCode?:string;createdAt:string
}

export interface Group {
  id:string;name:string;emoji:string;createdBy:string
  frequency:FreqType;amount:number;maxMembers:number
  collateral:number;lateFee:number;graceDays:number
  cycleStatus:CycleStatus;currentRound:number
  rulesVersion?:number;payBeforeJoin?:boolean;guarantorRequired?:boolean
  earlyWithdrawalAllowed?:boolean;earlyWithdrawalFeePercent?:number
  newMemberCollectLast?:boolean;trustedCircle?:boolean;platformFeePercent?:number
  guarantors?:Guarantor[];debts?:MemberDebt[]
  startDate:string|null;nextPayoutDate:string|null;inviteCode:string
  createdAt:string;updatedAt:string
  members?:GroupMember[];logs?:GroupLog[];rounds?:Round[]
}

export interface GroupMember {
  id:string;groupId:string;userId:string;position:number
  status:MemberStatus;isPremium:boolean;hasCollected:boolean
  collateralPaid:boolean;waitlist:boolean;debt:number
  collateralDue?:number|null;collateralBalance?:number;prepaidBalance?:number
  defaultFlag?:boolean;rulesVersionAccepted?:number|null
  joinedAt:string;exitedAt:string|null;exitReason:string|null
  user?:Pick<User,'id'|'name'|'avatarUrl'|'trustScore'|'phone'|'totalPayments'> & { roundsCompleted?:number; verificationStatus?:VerifStatus }
  paidThisRound?:number;isExempt?:boolean;withdrawals?:EarlyWithdrawal[]
}

export interface Round {
  id:string;groupId:string;roundNumber:number;collectorId:string
  dueDate:string;payoutDate:string|null;status:'open'|'paid_out'|'skipped'
  totalPot:number;totalCollected:number
  contributions?:RoundContribution[]
}

export interface RoundContribution {
  id:string;roundId:string;memberId:string
  amountDue:number;amountPaid:number;isExempt:boolean
  lateFeeApplied:number;dueDate:string;paidAt:string|null
}

export interface Transaction {
  id:string;userId:string;groupId:string|null;roundId:string|null
  type:TxType;status:TxStatus;amount:number;currency:string
  provider:string|null;providerReference:string|null
  description:string|null;note:string|null
  metadata:Record<string,unknown>;initiatedAt:string
  confirmedAt:string|null;failedAt:string|null
}

export interface EarlyWithdrawal {
  id:string;roundId:string;memberId:string
  transactionId:string;amount:number;note:string|null;withdrawnAt:string
}

export interface Notification {
  id:string;userId:string;type:NotifType
  title:string;body:string;read:boolean
  actionUrl:string|null;createdAt:string
}

export interface GroupLog {
  id:string;groupId:string;userId:string|null
  type:LogType;text:string;createdAt:string
}

export interface ApiResponse<T=unknown> { data:T|null;error:string|null;status:number }

export interface AuthResponse { user:User;accessToken:string }

export interface PaystackInitResponse {
  transactionId:string;reference:string
  authorizationUrl:string;accessCode:string
}

export interface Toast { id:string;msg:string;type:'success'|'error'|'info' }

export interface AppStore {
  user:User|null;groups:Group[];notifications:Notification[]
  toasts:Toast[];isBooting:boolean
  setUser(u:User|null):void
  setGroups(g:Group[]):void;updateGroup(g:Group):void;addGroup(g:Group):void
  setNotifications(n:Notification[]):void;markRead(id:string|'all'):void
  addNotification(n:Notification):void
  addToast(msg:string,type?:Toast['type']):void;removeToast(id:string):void
  setBooting(v:boolean):void
  reset():void
}

export interface Guarantor {
  id:string;memberId:string;guarantorMemberId:string;guarantorUserId:string
  capAmount:number;chargedAmount:number
  status:'pending'|'accepted'|'declined'|'charged'|'released';createdAt:string
}
export interface MemberDebt {
  id:string;memberId:string|null;userId:string;kind:string
  principal:number;seizedOffset:number;repaid:number;outstanding?:number
  status:'open'|'cleared';reason:string|null;createdAt:string;groupName?:string|null
}
