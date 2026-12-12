import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAdmin, toCamel } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth.ok === false) return auth.response
  const { data: users, error } = await auth.supabase.from('users')
    .select('id,name,email,phone,country_code,avatar_url,verification_status,id_document_type,id_document_url,trust_score,created_at')
    .eq('verification_status', 'pending')
    .order('created_at', { ascending: true })
  if (error) return apiErr('Failed to fetch pending verifications', 500)

  // id_document_url is a private-bucket path; hand the admin a
  // short-lived signed URL instead of a permanent link.
  const withSigned = await Promise.all((users ?? []).map(async (u: any) => {
    let signedUrl: string | null = null
    if (u.id_document_url && !String(u.id_document_url).startsWith('http')) {
      const { data } = await auth.supabase.storage.from('id-cards')
        .createSignedUrl(u.id_document_url, 60 * 10)
      signedUrl = data?.signedUrl ?? null
    }
    return { ...(toCamel(u) as any), idDocumentSignedUrl: signedUrl }
  }))
  return apiOk(withSigned)
}
