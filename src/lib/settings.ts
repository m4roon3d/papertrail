import { useSyncExternalStore } from 'react'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import type { Filter } from './scan/filters'
import type { PaperChoice } from './engine'
import { isNative } from './platform'

/** Everyday choices, kept on this device only. */
export interface Settings {
  theme: 'auto' | 'light' | 'dark'
  autoCrop: boolean
  scanFilter: Filter
  scanPaper: PaperChoice
  ocrLangs: string[]
  recents: boolean
  readFirst: boolean
  autoShutter: boolean
}

export const DEFAULTS: Settings = { theme: 'auto', autoCrop: true, scanFilter: 'auto', scanPaper: 'a4', ocrLangs: ['eng'], recents: true, readFirst: true, autoShutter: true }
const KEY = 'papertrail.settings'

function read(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return { ...DEFAULTS } }
}

let current = read()
const subs = new Set<() => void>()

export const getSettings = () => current

export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  current = { ...current, [k]: v }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* private mode */ }
  if (k === 'theme') {
    // cross-fade the whole screen when the look changes
    const d = document as any
    if (d.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) d.startViewTransition(applyTheme)
    else applyTheme()
  }
  subs.forEach(f => f())
}

export function useSettings(): Settings {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, getSettings)
}

const dark = () => current.theme === 'dark' || (current.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)

export function applyTheme() {
  const el = document.documentElement
  if (current.theme === 'auto') el.removeAttribute('data-theme')
  else el.setAttribute('data-theme', current.theme)
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const forDark = (m.media || '').includes('dark')
    m.content = current.theme === 'auto' ? (forDark ? '#16161a' : '#f6f3ee') : (current.theme === 'dark' ? '#16161a' : '#f6f3ee')
  }
  // status bar icons must stay readable when the app's look differs from the phone's
  if (isNative) SystemBars.setStyle({ style: dark() ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
}

export function startTheme() {
  applyTheme()
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (current.theme === 'auto') applyTheme() })
}
