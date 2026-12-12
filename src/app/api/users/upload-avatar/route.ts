import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  let fd: FormData
  try { fd = await req.formData() } catch { return apiErr('Could not parse form data', 400) }
  const file = fd.get('file') as File | null
  if (!file) return apiErr('No file provided', 400)
  if (file.size > 5 * 1024 * 1024) return apiErr('File too large (max 5MB)', 400)
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return apiErr('Only JPG, PNG, WebP allowed', 400)
  const supa = createServiceSupabase()
  const ext = file.type.split('/')[1]
  const path = `avatars/${auth.userId}/${Date.now()}.${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())
  const { error } = await supa.storage.from('avatars').upload(path, buffer, { contentType: file.type, upsert: true })
  if (error) return apiErr('Upload failed', 500)
  const { data: pub } = supa.storage.from('avatars').getPublicUrl(path)
  await supa.from('users').update({ avatar_url: pub.publicUrl }).eq('id', auth.userId)
  return apiOk({ url: pub.publicUrl })
}
