import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()

export interface IncomingFile { path: string; name: string; mime: string; via?: 'view' | 'share' }
interface PapertrailFilesPlugin {
  getIncoming(): Promise<{ files: IncomingFile[] }>
  saveAs(o: { path: string; name: string; mime: string }): Promise<{ saved: boolean }>
  addListener(ev: 'incoming', cb: () => void): Promise<PluginListenerHandle>
}
const Native = registerPlugin<PapertrailFilesPlugin>('PapertrailFiles')

function toB64(bytes: Uint8Array): string {
  let s = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as any)
  return btoa(s)
}

async function toCache(bytes: Uint8Array, name: string): Promise<string> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const path = `out/${name}`
  const chunk = 3 * 1024 * 1024
  await Filesystem.writeFile({ path, data: toB64(bytes.subarray(0, chunk)), directory: Directory.Cache, recursive: true })
  for (let i = chunk; i < bytes.length; i += chunk) {
    await Filesystem.appendFile({ path, data: toB64(bytes.subarray(i, i + chunk)), directory: Directory.Cache })
  }
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache })
  return uri
}

/** Returns false if the person cancelled. */
export async function saveFile(bytes: Uint8Array, name: string, mime: string): Promise<boolean> {
  if (isNative) {
    const uri = await toCache(bytes, name)
    const r = await Native.saveAs({ path: uri, name, mime })
    return r.saved
  }
  const w = window as any
  if (w.showSaveFilePicker && !/Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try {
      const ext = name.split('.').pop() || 'pdf'
      const h = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: ext.toUpperCase(), accept: { [mime]: ['.' + ext] } }] })
      const s = await h.createWritable()
      await s.write(bytes)
      await s.close()
      return true
    } catch (e: any) {
      if (e?.name === 'AbortError') return false
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return true
}

export function canShare(): boolean {
  if (isNative) return true
  try {
    return !!navigator.canShare?.({ files: [new File([new Uint8Array(1)], 'a.pdf', { type: 'application/pdf' })] })
  } catch { return false }
}

export async function shareFile(bytes: Uint8Array, name: string, mime: string): Promise<boolean> {
  if (isNative) {
    const uri = await toCache(bytes, name)
    const { Share } = await import('@capacitor/share')
    try { await Share.share({ files: [uri], title: name }) } catch { return false }
    return true
  }
  const file = new File([bytes as BlobPart], name, { type: mime })
  try { await navigator.share({ files: [file], title: name }); return true } catch { return false }
}

/** Files handed to the app from Android's Share or Open with menus. `view` is true when they came from Open with. */
export async function takeIncoming(): Promise<{ files: File[]; view: boolean }> {
  if (!isNative) return { files: [], view: false }
  const { files } = await Native.getIncoming()
  const out: File[] = []
  const view = files.length > 0 && files.every(f => f.via === 'view')
  for (const f of files) {
    const res = await fetch(Capacitor.convertFileSrc(f.path))
    const buf = await res.arrayBuffer()
    out.push(new File([buf], f.name, { type: f.mime }))
  }
  return { files: out, view }
}

export function onIncoming(cb: () => void) {
  if (!isNative) return () => {}
  let h: PluginListenerHandle | undefined
  Native.addListener('incoming', cb).then(x => (h = x))
  return () => { h?.remove() }
}

/** Desktop Chrome "Open with" for installed PWA */
export function onLaunchFiles(cb: (files: File[]) => void) {
  const lq = (window as any).launchQueue
  if (!lq) return
  lq.setConsumer(async (p: any) => {
    if (!p?.files?.length) return
    cb(await Promise.all(p.files.map((h: any) => h.getFile())))
  })
}
