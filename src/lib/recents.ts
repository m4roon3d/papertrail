import { get, set, del } from 'idb-keyval'
import { uid } from './util'
import { getSettings } from './settings'

export interface Recent { id: string; name: string; size: number; pages: number; at: number }
const LIST = 'recents-v1'
const MAX = 12
const MAX_BYTES = 150 * 1024 * 1024

export async function listRecents(): Promise<Recent[]> {
  return ((await get(LIST)) as Recent[] | undefined) ?? []
}

export async function addRecent(name: string, bytes: Uint8Array, pages: number): Promise<void> {
  if (!getSettings().recents || bytes.length > 60 * 1024 * 1024) return
  let list = (await listRecents()).filter(r => r.name !== name)
  const r: Recent = { id: uid('r'), name, size: bytes.length, pages, at: Date.now() }
  await set('file:' + r.id, bytes)
  list.unshift(r)
  let total = 0
  const keep: Recent[] = []
  for (const x of list) {
    total += x.size
    if (keep.length < MAX && total <= MAX_BYTES) keep.push(x)
    else await del('file:' + x.id)
  }
  await set(LIST, keep)
}

export async function loadRecent(id: string): Promise<Uint8Array | undefined> {
  return get('file:' + id)
}

export async function removeRecent(id: string) {
  await del('file:' + id)
  await set(LIST, (await listRecents()).filter(r => r.id !== id))
}

export async function clearRecents() {
  for (const r of await listRecents()) await del('file:' + r.id)
  await set(LIST, [])
}
