'use client'
// src/components/layout/Providers.tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { useEffect, useState } from 'react'
import { ToastContainer, ErrorBoundary } from '@/components/ui'
import { InstallPrompt } from '@/components/layout/InstallPrompt'

function OfflineBanner() {
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  if (!offline) return null
  return (
    <div role="alert" style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 10000, background: '#3d2800', color: '#f5a623', textAlign: 'center', padding: '8px 14px', fontSize: 13, fontWeight: 700 }}>
      You are offline. Changes will not save until your connection returns.
    </div>
  )
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, err: any) => count < 1 && !String(err?.message ?? '').includes('401'),
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  }))
  return (
    <QueryClientProvider client={qc}>
      <ErrorBoundary>
        <OfflineBanner />
        {children}
        <InstallPrompt />
        <ToastContainer />
      </ErrorBoundary>
      {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />}
    </QueryClientProvider>
  )
}
