import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

const MAX_BYTES = 8 * 1024 * 1024
const ALLOWED: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
}
const docTypeSchema = z.string().trim().min(2).max(40)

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // Read the body exactly once, as multipart form data.
  const fd = await req.formData().catch(() => null)
  if (!fd) return apiErr('Expected multipart form data with file and docType', 400)
  const file = fd.get('file')
  const docType = docTypeSchema.safeParse(fd.get('docType'))
  if (!(file instanceof File) || !docType.success) return apiErr('File and document type required', 400)
  if (file.size === 0 || file.size > MAX_BYTES) return apiErr('File must be between 1 byte and 8MB', 400)
  const ext = ALLOWED[file.type]
  if (!ext) return apiErr('Only JPG, PNG, WebP or PDF documents are accepted', 400)

  const supa = auth.supabase
  // Private bucket (created in migration 007); path is server-chosen,
  // never derived from the client filename.
  const filePath = `verifications/${auth.userId}/${Date.now()}.${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())
  const { error: uploadError } = await supa.storage
    .from('id-cards')
    .upload(filePath, buffer, { contentType: file.type, upsert: false })
  if (uploadError) {
    console.error('[KYC] Upload error:', uploadError)
    return apiErr('Failed to upload document', 500)
  }

  const { error: updateError } = await supa.from('users').update({
    verification_status: 'pending',
    id_document_type: docType.data,
    id_document_url: filePath,
    updated_at: new Date().toISOString(),
  }).eq('id', auth.userId)
  if (updateError) {
    console.error('[KYC] DB update error:', updateError)
    return apiErr('Failed to update verification status', 500)
  }

  await supa.from('notifications').insert({
    user_id: auth.userId, type: 'system', title: 'ID Submitted 📂',
    body: `Your ${docType.data} has been submitted for manual review. This usually takes 24-48 hours.`,
  })
  return apiOk({ status: 'pending' })
}
