import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const formData = await req.json().catch(() => null)
  // Wait, the client sends FormData, so we should use req.formData()
  const fd = await req.formData().catch(() => null)
  if (!fd) return apiErr('No data received', 400)

  const file = fd.get('file') as File
  const docType = fd.get('docType') as string

  if (!file || !docType) {
    return apiErr('File and document type required', 400)
  }

  const supa = createServiceSupabase()
  const fileExt = file.name.split('.').pop()
  const fileName = `${auth.userId}/${Date.now()}.${fileExt}`
  const filePath = `verifications/${fileName}`

  // 1. Upload to Supabase Storage (kyc-docs bucket)
  const { error: uploadError } = await supa.storage
    .from('kyc-docs')
    .upload(filePath, file, {
      contentType: file.type,
      upsert: true
    })

  if (uploadError) {
    console.error('[KYC] Upload error:', uploadError)
    return apiErr('Failed to upload document', 500)
  }

  // 2. Update user record
  const { error: updateError } = await supa.from('users').update({
    verification_status: 'pending',
    id_document_url: filePath,
    updated_at: new Date().toISOString()
  }).eq('id', auth.userId)

  if (updateError) {
    console.error('[KYC] DB update error:', updateError)
    return apiErr('Failed to update verification status', 500)
  }

  // 3. Create a notification for the user
  await supa.from('notifications').insert({
    user_id: auth.userId,
    type: 'system',
    title: 'ID Submitted 📂',
    body: `Your ${docType} has been submitted for manual review. This usually takes 24-48 hours.`,
  })

  return apiOk({ status: 'pending' })
}
