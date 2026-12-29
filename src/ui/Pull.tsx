import { useEffect, useRef, useState } from 'react'
import { RotateCw, Check } from 'lucide-react'
import { buzz } from '../lib/haptics'

const TRIGGER = 72
const MAX = 120

/** Pull down from the top of the page to refresh, as in phone apps. Touch only. */
export function usePullToRefresh(onRefresh: () => Promise<unknown>) {
  const [pull, setPull] = useState(0)
  const [state, setState] = useState<'idle' | 'pulling' | 'busy' | 'done'>('idle')
  const start = useRef<number | null>(null)
  const pullRef = useRef(0)
  const busy = useRef(false)
  const fn = useRef(onRefresh)
  fn.current = onRefresh

  useEffect(() => {
    const top = () => (document.scrollingElement?.scrollTop ?? window.scrollY) <= 0
    const blocked = () => !!document.querySelector('.scrim, .scan, .viewer, .editor, .batch, .compare, .reader')
    const down = (e: TouchEvent) => { start.current = !busy.current && e.touches.length === 1 && top() && !blocked() ? e.touches[0].clientY : null }
    const move = (e: TouchEvent) => {
      if (start.current == null) return
      const dy = e.touches[0].clientY - start.current
      if (dy <= 0) { if (pullRef.current) { pullRef.current = 0; setPull(0); setState('idle') } return }
      if (!top()) { start.current = null; return }
      e.preventDefault()
      // the further it goes, the harder it pulls back
      const p = Math.min(MAX, MAX * (1 - Math.exp(-dy / 190)))
      pullRef.current = p
      setPull(p); setState('pulling')
    }
    const up = async () => {
      if (start.current == null) return
      start.current = null
      const p = pullRef.current
      pullRef.current = 0
      if (p < TRIGGER) { setPull(0); setState('idle'); return }
      busy.current = true
      setPull(64); setState('busy')
      buzz('tap')
      const t = performance.now()
      try { await fn.current() } catch { /* the lists keep what they had */ }
      await new Promise(r => setTimeout(r, Math.max(0, 550 - (performance.now() - t))))
      setState('done')
      await new Promise(r => setTimeout(r, 420))
      setPull(0); setState('idle'); busy.current = false
    }
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchmove', move, { passive: false })
    window.addEventListener('touchend', up)
    window.addEventListener('touchcancel', up)
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
    }
  }, [])
  return { pull, state }
}

export function PullIndicator({ pull, state }: { pull: number; state: string }) {
  const ready = pull >= TRIGGER
  return (
    <div className={`ptr ${state}`} style={{ transform: `translate(-50%, ${pull * 0.55 - 44}px)`, opacity: Math.min(1, pull / 40) }} aria-hidden={state === 'idle'}
      role="status" aria-label={state === 'busy' ? 'Refreshing' : state === 'done' ? 'Up to date' : undefined}>
      <span className={ready && state === 'pulling' ? 'ready' : ''} style={state === 'pulling' ? { transform: `rotate(${pull * 3}deg)` } : undefined}>
        {state === 'done' ? <Check size={20} /> : <RotateCw size={19} />}
      </span>
    </div>
  )
}
