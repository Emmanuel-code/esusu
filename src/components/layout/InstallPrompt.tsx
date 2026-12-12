'use client'
// src/components/layout/InstallPrompt.tsx
// "Install eSusu" banner. Chromium: captures beforeinstallprompt and only
// shows the button once Chrome says the app is installable — Chrome decides
// when (or whether) that event fires, we cannot force it. iOS Safari has no
// install prompt API, so it gets Share -> Add to Home Screen instructions.
// Hidden when already installed (standalone display / appinstalled), and a
// dismissal is remembered for 30 days so it never nags.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  INSTALL_DISMISSED_KEY,
  INSTALL_INSTALLED_KEY,
  isDismissalActive,
  isIosSafari,
  isStandaloneDisplay,
} from '@/lib/pwa-install'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

type Mode = 'hidden' | 'chromium' | 'ios'

const C = { sf: '#0c0f1c', border: '#1e2a3a', teal: '#00c9a7', text: '#e8ecff', sub: '#a8b8d8', bg: '#07090f' }

function storageGet(key: string): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}
function storageSet(key: string, value: string) {
  try { window.localStorage.setItem(key, value) } catch { /* private mode etc. */ }
}

export function InstallPrompt() {
  const [mode, setMode] = useState<Mode>('hidden')
  const [showIosSteps, setShowIosSteps] = useState(false)
  const [installing, setInstalling] = useState(false)
  const deferred = useRef<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    const standalone = isStandaloneDisplay(
      window.matchMedia('(display-mode: standalone)').matches,
      (window.navigator as Navigator & { standalone?: boolean }).standalone,
    )
    if (standalone || storageGet(INSTALL_INSTALLED_KEY) === '1') return
    if (isDismissalActive(storageGet(INSTALL_DISMISSED_KEY), Date.now())) return

    const onBeforeInstall = (e: Event) => {
      e.preventDefault() // stop Chrome's mini-infobar; our button drives it
      deferred.current = e as BeforeInstallPromptEvent
      setMode('chromium')
    }
    const onInstalled = () => {
      deferred.current = null
      storageSet(INSTALL_INSTALLED_KEY, '1')
      setMode('hidden')
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)

    // iOS Safari never fires beforeinstallprompt — offer manual steps.
    if (isIosSafari(window.navigator.userAgent, window.navigator.maxTouchPoints)) {
      setMode('ios')
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const dismiss = useCallback(() => {
    storageSet(INSTALL_DISMISSED_KEY, String(Date.now()))
    setMode('hidden')
  }, [])

  const install = useCallback(async () => {
    const promptEvent = deferred.current
    if (!promptEvent || installing) return
    setInstalling(true)
    try {
      await promptEvent.prompt()
      const choice = await promptEvent.userChoice
      deferred.current = null // a captured prompt can only be used once
      if (choice.outcome === 'accepted') {
        storageSet(INSTALL_INSTALLED_KEY, '1')
        setMode('hidden')
      } else {
        dismiss() // said no in Chrome's dialog too — back off for 30 days
      }
    } catch {
      deferred.current = null
      setMode('hidden')
    } finally {
      setInstalling(false)
    }
  }, [dismiss, installing])

  if (mode === 'hidden') return null

  return (
    <div
      role="region"
      aria-label="Install eSusu"
      style={{
        position: 'fixed', left: 12, right: 12,
        // Sit above the app bottom nav (and the home-indicator safe area).
        bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))',
        maxWidth: 560, margin: '0 auto', zIndex: 900,
        background: C.sf, border: `1px solid ${C.border}`, borderRadius: 16,
        padding: '12px 14px', boxShadow: '0 12px 32px rgba(0,0,0,.5)',
        animation: 'fadeUp .35s ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="" width={44} height={44} style={{ borderRadius: 11, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: C.text }}>Install eSusu</div>
          <div style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.4 }}>
            Add it to your home screen for one-tap access to your susu groups.
          </div>
        </div>
        {mode === 'chromium' ? (
          <button
            onClick={install}
            disabled={installing}
            style={{
              background: C.teal, color: C.bg, border: 'none', borderRadius: 10,
              padding: '10px 14px', fontSize: 13.5, fontWeight: 800,
              cursor: installing ? 'wait' : 'pointer', opacity: installing ? 0.6 : 1,
              fontFamily: 'inherit', flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            {installing ? 'Installing…' : 'Install eSusu'}
          </button>
        ) : (
          <button
            onClick={() => setShowIosSteps(s => !s)}
            aria-expanded={showIosSteps}
            style={{
              background: C.teal, color: C.bg, border: 'none', borderRadius: 10,
              padding: '10px 14px', fontSize: 13.5, fontWeight: 800,
              cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, whiteSpace: 'nowrap',
            }}
          >
            How to install
          </button>
        )}
        <button
          onClick={dismiss}
          aria-label="Dismiss install prompt"
          style={{
            background: 'none', border: 'none', color: C.sub, cursor: 'pointer',
            fontSize: 18, lineHeight: 1, padding: 6, flexShrink: 0, fontFamily: 'inherit',
          }}
        >
          ×
        </button>
      </div>
      {mode === 'ios' && showIosSteps && (
        <ol style={{ margin: '12px 0 2px 20px', padding: 0, fontSize: 13.5, color: C.text, lineHeight: 1.7 }}>
          <li>Tap the <strong>Share</strong> button in Safari (the square with an arrow pointing up).</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong> — eSusu will sit on your home screen like an app.</li>
        </ol>
      )}
    </div>
  )
}
