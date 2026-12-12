import type { MetadataRoute } from 'next'
import { APP_URL } from '@/lib/env'

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = APP_URL.replace(/\/$/, '')
  return [
    { url: baseUrl, lastModified: new Date(), changeFrequency: 'yearly', priority: 1 },
    { url: `${baseUrl}/auth`, lastModified: new Date(), changeFrequency: 'yearly', priority: 0.5 },
    { url: `${baseUrl}/privacy`, lastModified: new Date(), changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/terms`, lastModified: new Date(), changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/support`, lastModified: new Date(), changeFrequency: 'yearly', priority: 0.3 },
  ]
}
