'use client'
import { useState } from 'react'
import { usePendingVerifications, useAdminVerifyUser } from '@/hooks'
import { Avatar, Btn, Tag, Skeleton, Spin, Modal, Inp, Lbl } from '@/components/ui'
import { useUser } from '@/store'
import { useRouter } from 'next/navigation'

const C = { teal: '#00c9a7', red: '#ff4d6d', card: '#111827', border: '#1e2a3a', text: '#e8ecff', sub: '#7a8aaa', muted: '#94a8cc' }

function VerificationCard({ user }: { user: any }) {
  const [note, setNote] = useState('')
  const [showReject, setShowReject] = useState(false)
  const { mutate: verifyUser, isPending: updating } = useAdminVerifyUser()

  // ID images are served only via a backend-issued signed URL on the
  // pending-verifications payload. Never sign from the anon client.
  const idUrl: string | undefined = user.idDocumentSignedUrl ?? user.signedUrl ?? undefined
  const loadingId = false

  const handleApprove = () => {
    if (confirm(`Approve verification for ${user.name}?`)) {
      verifyUser({ userId: user.id, status: 'verified' })
    }
  }

  const handleReject = () => {
    if (!note.trim()) return alert('Please provide a reason for rejection')
    verifyUser({ userId: user.id, status: 'rejected', note })
    setShowReject(false)
  }

  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 16, padding: 20, marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar initials={user.name?.[0] || '?'} src={user.avatarUrl} size={48} />
          <div>
            <div style={{ fontSize: 16, fontWeight: 900, color: C.text }}>{user.name}</div>
            <div style={{ fontSize: 12, color: C.sub }}>{user.phone} · {user.idDocumentType}</div>
          </div>
        </div>
        <Tag c={C.teal}>Pending Review</Tag>
      </div>

      <div className="verify-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 20 }}>
        <div>
          <Lbl>Profile Picture</Lbl>
          <div style={{ width: '100%', height: 240, background: C.muted, borderRadius: 12, overflow: 'hidden', border: `1.5px solid ${C.border}` }}>
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="Member profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.sub }}>No Profile Pic</div>
            )}
          </div>
        </div>
        <div>
          <Lbl>ID Card Document</Lbl>
          <div style={{ width: '100%', height: 240, background: C.muted, borderRadius: 12, overflow: 'hidden', border: `1.5px solid ${C.border}`, position: 'relative' }}>
            {loadingId ? (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spin /></div>
            ) : idUrl ? (
              <img src={idUrl} alt="Uploaded ID document" style={{ width: '100%', height: '100%', objectFit: 'contain' }} onClick={() => window.open(idUrl, '_blank')} />
            ) : (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.sub, padding: 16, textAlign: 'center', fontSize: 13, lineHeight: 1.6 }}>ID image unavailable — the secure document endpoint is not configured yet. Do not approve without seeing the document.</div>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12 }}>
        <Btn full v="primary" loading={updating} disabled={!idUrl} onClick={handleApprove}>Approve User</Btn>
        <Btn full v="danger" onClick={() => setShowReject(true)}>Reject</Btn>
      </div>

      {showReject && (
        <Modal title="Reject Verification" sub={`Reason for rejecting ${user.name}`} onClose={() => setShowReject(false)}>
          <div style={{ marginBottom: 16 }}>
            <Lbl req>Rejection Reason</Lbl>
            <Inp value={note} onChange={setNote} placeholder="e.g. ID photo is blurry, Please retake." />
          </div>
          <Btn full v="danger" loading={updating} onClick={handleReject}>Confirm Rejection</Btn>
        </Modal>
      )}
    </div>
  )
}

export default function AdminVerifyPage() {
  const user = useUser()
  const router = useRouter()
  const { data: pendingUsers = [], isLoading, error } = usePendingVerifications()

  if (isLoading) return <div style={{ padding: 40, textAlign: 'center' }}><Spin size={40} /></div>
  if (!user?.isAdmin) {
    return <div style={{ padding: 40, textAlign: 'center', color: C.red }}>Access Denied: Admin Only</div>
  }

  return (
    <div style={{ padding: '24px 20px', maxWidth: 800, margin: '0 auto' }}>
      <div style={{ marginBottom: 30 }}>
        <h1 style={{ fontSize: 28, fontWeight: 900, color: C.text, margin: 0 }}>Review Verifications</h1>
        <p style={{ color: C.sub, fontSize: 14, marginTop: 4 }}>Compare ID cards with profile pictures to verify users.</p>
      </div>

      {pendingUsers.length === 0 ? (
        <div style={{ padding: 60, textAlign: 'center', background: C.card, borderRadius: 20, border: `1px solid ${C.border}` }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>🎉</div>
          <div style={{ fontSize: 16, fontWeight: 900, color: C.text }}>All caught up!</div>
          <div style={{ color: C.sub, marginTop: 4 }}>No pending verifications to review.</div>
        </div>
      ) : (
        pendingUsers.map(u => <VerificationCard key={u.id} user={u} />)
      )}
    </div>
  )
}
