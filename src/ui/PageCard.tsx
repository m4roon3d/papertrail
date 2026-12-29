import { memo, useEffect, useRef, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, RotateCw, Trash2, Maximize2 } from 'lucide-react'
import type { Page, Source } from '../lib/types'
import { pageImage } from '../lib/render'

interface Props {
  page: Page
  src: Source
  n: number
  selected: boolean
  width: number
  onActivate: (e: React.MouseEvent | React.KeyboardEvent, key: string) => void
  onToggle: (key: string) => void
  onOpen: (key: string) => void
  onRotate: (key: string) => void
  onDelete: (key: string) => void
}

export const PageCard = memo(function PageCard({ page, src, n, selected, width, onActivate, onToggle, onOpen, onRotate, onDelete }: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.key })
  const [url, setUrl] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    let live = true
    const io = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) {
        io.disconnect()
        pageImage(src.doc, src.id, page.index, width).then(u => live && setUrl(u)).catch(() => {})
      }
    }, { rootMargin: '600px' })
    io.observe(el)
    return () => { live = false; io.disconnect() }
  }, [src, page.index, width])

  const size = src.sizes[page.index]
  const odd = page.rot === 90 || page.rot === 270
  const a = odd ? size.h / size.w : size.w / size.h // displayed width/height
  const style = { transform: CSS.Translate.toString(transform), transition }
  const label = `Page ${n}${selected ? ', selected' : ''}${page.rot ? `, turned ${page.rot} degrees` : ''}`

  return (
    <div ref={setNodeRef} style={style} className={'card' + (selected ? ' sel' : '') + (isDragging ? ' dragging' : '')}
      {...attributes} {...listeners}
      role="option" aria-selected={selected} aria-label={label}
      onClick={e => onActivate(e, page.key)}
      onDoubleClick={() => onOpen(page.key)}
      onKeyDown={e => {
        listeners?.onKeyDown?.(e)
        if (e.defaultPrevented) return
        if (e.key === 'Enter') onOpen(page.key)
        if (e.key === ' ') { e.preventDefault(); onToggle(page.key) }
      }}
      onContextMenu={e => { if (matchMedia('(pointer: coarse)').matches) e.preventDefault() }}
    >
      <button className="check" tabIndex={-1} aria-hidden onClick={e => { e.stopPropagation(); onToggle(page.key) }} onPointerDown={e => e.stopPropagation()}>
        <Check size={15} strokeWidth={3} />
      </button>
      <div className="thumb" ref={box}>
        <div className="paper" style={{ width: a >= 1 ? '100%' : `${a * 100 / 0.78}%`, maxWidth: '100%', aspectRatio: String(a), position: 'relative' }}>
          {url
            ? <img src={url} alt="" draggable={false} style={{ position: 'absolute', top: '50%', left: '50%', width: odd ? `${100 / a}%` : '100%', height: 'auto', transform: `translate(-50%,-50%) rotate(${page.rot}deg)`, transition: 'transform .25s' }} />
            : <div className="ph" />}
        </div>
      </div>
      <div className="hover-acts" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
        <button title="Turn right (R)" aria-label={`Turn page ${n} right`} onClick={() => onRotate(page.key)}><RotateCw size={16} /></button>
        <button title="View (Enter)" aria-label={`View page ${n}`} onClick={() => onOpen(page.key)}><Maximize2 size={15} /></button>
        <button title="Delete (Del)" aria-label={`Delete page ${n}`} onClick={() => onDelete(page.key)}><Trash2 size={15} /></button>
      </div>
      <span className="num">{n}</span>
    </div>
  )
})
