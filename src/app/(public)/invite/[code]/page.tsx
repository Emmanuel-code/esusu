import { redirect } from 'next/navigation'

// One join flow: legacy /invite links go to /join, which requires an
// explicit confirmation before joining.
export default function InvitePage({ params }: { params: { code: string } }) {
  redirect(`/join/${encodeURIComponent(params.code.toUpperCase())}`)
}
