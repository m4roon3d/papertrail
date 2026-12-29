import type { PDFDocumentProxy } from 'pdfjs-dist'

export type Rot = 0 | 90 | 180 | 270

export interface Source {
  id: string
  name: string
  bytes: Uint8Array
  doc: PDFDocumentProxy
  count: number
  /** page sizes in points, after the page's own rotation */
  sizes: { w: number; h: number }[]
}

export interface Page {
  key: string
  src: string
  index: number
  rot: Rot
}

export interface Lock {
  user: string
  owner?: string
  noPrint?: boolean
  noCopy?: boolean
  noEdit?: boolean
}

export interface Snapshot {
  pages: Page[]
  lock?: Lock
  name: string
}
