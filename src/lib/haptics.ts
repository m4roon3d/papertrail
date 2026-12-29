import { isNative } from './platform'

/** Little vibrations: a light tap, a selection tick, and a "done" pattern. Off when the phone asks for less motion. */
type Kind = 'tap' | 'select' | 'success'
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
let plugin: Promise<typeof import('@capacitor/haptics')> | null = null

export function buzz(kind: Kind = 'tap') {
  if (calm()) return
  if (isNative) {
    plugin ??= import('@capacitor/haptics')
    plugin.then(({ Haptics, ImpactStyle, NotificationType }) => {
      if (kind === 'select') return Haptics.selectionChanged().catch(() => Haptics.impact({ style: ImpactStyle.Light }))
      if (kind === 'success') return Haptics.notification({ type: NotificationType.Success })
      return Haptics.impact({ style: ImpactStyle.Light })
    }).catch(() => {})
    return
  }
  navigator.vibrate?.(kind === 'success' ? [12, 60, 18] : kind === 'select' ? 6 : 10)
}
