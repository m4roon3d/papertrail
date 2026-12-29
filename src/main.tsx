import './polyfills'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { isNative } from './lib/platform'
import { startTheme } from './lib/settings'

startTheme()

if (!isNative) {
  import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true })).catch(() => {})
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

// let the start-up splash finish its short animation, then fade it out
const splash = document.getElementById('splash')
if (splash) {
  const at = (window as any).__splashAt ?? 0
  const wait = Math.max(0, 900 - (performance.now() - at))
  setTimeout(() => {
    requestAnimationFrame(() => {
      splash.classList.add('out')
      setTimeout(() => splash.remove(), 400)
    })
  }, wait)
}
