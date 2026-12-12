import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

const ALLOWED: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const fd = await req.formData().catch(() => null)
  const file = fd?.get('file')
  if (!(file instanceof File)) return apiErr('No file provided', 400)
  if (file.size === 0 || file.size > 5 * 1024 * 1024) return apiErr('File too large (max 5MB)', 400)
  const ext = ALLOWED[file.type]
  if (!ext) return apiErr('Only JPG, PNG, WebP allowed', 400)

  const supa = auth.supabase
  const path = `avatars/${auth.userId}/${Date.now()}.${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())
  const { error } = await supa.storage.from('avatars')
    .upload(path, buffer, { contentType: file.type, upsert: true })
  if (error) return apiErr('Upload failed', 500)
  const { data: pub } = supa.storage.from('avatars').getPublicUrl(path)
  await supa.from('users').update({ avatar_url: pub.publicUrl }).eq('id', auth.userId)
  return apiOk({ url: pub.publicUrl })
}
