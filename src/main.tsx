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
