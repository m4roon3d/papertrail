import { buzz } from '../lib/haptics'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DndContext, closestCenter, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import {
  ArrowLeft, Undo2, Redo2, Download, Share2, Plus, ScanLine, Minimize2, Scissors, LockKeyhole, ImageDown, RotateCw, RotateCcw,
  Trash2, Copy, FileOutput, X, CheckSquare, MoreHorizontal, FilePlus, ArrowDownUp, Search, Lock, Info, ListChecks, Signature, ClipboardList, EyeOff, Hash, Droplets, ScanText, FileType2, FileText, ListOrdered, GitCompare, Sparkles, BadgeCheck, Archive, BookOpen } from 'lucide-react'
import * as S from '../lib/store'
import { useStore } from '../lib/store'
import { PageCard } from './PageCard'
import { fmtBytes } from '../lib/util'
import { canShare } from '../lib/platform'
import { toast, useMedia } from './kit'
import type { Intent } from './Home'

export type Tool = 'compress' | 'split' | 'images' | 'protect' | 'save' | 'share' | 'more' | 'palette' | 'about' | 'info' | 'extract' | 'markup' | 'form' | 'redact' | 'numbers' | 'watermark' | 'ocr' | 'word' | 'text' | 'recipes' | 'compare' | 'smart' | 'cert' | 'pdfa'

interface Props {
  openTool: (t: Tool) => void
  onBack: () => void
  onScan: (at?: number) => void
  onAdd: (at?: number) => void
  onView: (key: string) => void
  onRead: () => void
  intent: Intent
  clearIntent: () => void
}

export function Workspace({ openTool, onBack, onScan, onAdd, onView, onRead, intent, clearIntent }: Props) {
  const pages = useStore(s => s.pages)
  const sources = useStore(s => s.sources)
  const selected = useStore(s => s.selected)
  const name = useStore(s => s.name)
  const lock = useStore(s => s.lock)
  const canUndo = useStore(s => s.past.length > 0)
  const canRedo = useStore(s => s.future.length > 0)
  const openedSize = useStore(s => s.openedSize)
  const wide = useMedia('(min-width: 900px)')
  const fine = useMedia('(pointer: fine)')
  const [title, setTitle] = useState(name)
  useEffect(() => setTitle(name), [name])
  const anchor = useRef<string | null>(null)
  const dragged = useRef(0)
  const selMode = selected.size > 0

  useEffect(() => { if (intent) { openTool(intent); clearIntent() } }, [intent, openTool, clearIntent])

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 260, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const toggle = useCallback((key: string) => {
    const s = new Set(S.getState().selected)
    s.has(key) ? s.delete(key) : s.add(key)
    anchor.current = key
    buzz('select')
    S.setSelected(s)
  }, [])

  const activate = useCallback((e: React.MouseEvent | React.KeyboardEvent, key: string) => {
    if (Date.now() - dragged.current < 250) return
    const st = S.getState()
    if (fine) {
      if (e.shiftKey && anchor.current) {
        const ids = st.pages.map(p => p.key)
        const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(key)].sort((x, y) => x - y)
        S.setSelected(new Set(ids.slice(a, b + 1)))
      } else if (e.ctrlKey || e.metaKey) toggle(key)
      else { anchor.current = key; S.setSelected(st.selected.size === 1 && st.selected.has(key) ? new Set() : new Set([key])) }
    } else {
      if (st.selected.size) toggle(key)
      else onView(key)
    }
  }, [fine, toggle, onView])

  const onDragStart = (_e: DragStartEvent) => buzz('tap')
  const onDragEnd = (e: DragEndEvent) => {
    dragged.current = Date.now()
    const { active, over, delta } = e
    if (!over || active.id === over.id) {
      if (Math.abs(delta.x) + Math.abs(delta.y) < 8 && !fine) toggle(String(active.id)) // long press without moving selects
      return
    }
    const st = S.getState()
    const ids = st.pages.map(p => p.key)
    const from = ids.indexOf(String(active.id)), to = ids.indexOf(String(over.id))
    if (st.selected.has(String(active.id)) && st.selected.size > 1) {
      const moving = st.pages.filter(p => st.selected.has(p.key))
      const rest = st.pages.filter(p => !st.selected.has(p.key))
      let at = rest.findIndex(p => p.key === over.id)
      if (at < 0) at = rest.length
      if (to > from) at += 1
      S.setPages([...rest.slice(0, at), ...moving, ...rest.slice(at)])
    } else {
      S.setPages(arrayMove(st.pages, from, to))
    }
  }

  const sel = selected
  const target = () => (sel.size ? sel : new Set(pages.map(p => p.key)))
  const del = useCallback((keys: Set<string>) => {
    if (keys.size === S.getState().pages.length) { toast('A PDF needs at least one page. Select fewer pages to delete.', { err: true }); return }
    S.remove(keys)
    toast(`${keys.size === 1 ? 'Page' : keys.size + ' pages'} deleted`, { action: { label: 'Undo', run: S.undo } })
  }, [])

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [role=dialog]')) return
      const mod = e.ctrlKey || e.metaKey
      const st = S.getState()
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? S.redo() : S.undo() }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); S.redo() }
      else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); S.setSelected(new Set(st.pages.map(p => p.key))) }
      else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); openTool('save') }
      else if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); onAdd() }
      else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openTool('palette') }
      else if (e.key === 'Escape' && st.selected.size) S.setSelected(new Set())
      else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selected.size) { e.preventDefault(); del(st.selected) }
      else if (e.key.toLowerCase() === 'r' && !mod) S.rotate(st.selected.size ? st.selected : new Set(st.pages.map(p => p.key)), e.shiftKey ? -90 : 90)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openTool, onAdd, del])

  const width = wide ? 150 : 110
  const afterSel = () => {
    if (!sel.size) return undefined
    let last = -1
    pages.forEach((p, i) => { if (sel.has(p.key)) last = i })
    return last + 1
  }

  const info = useMemo(() => {
    const n = pages.length
    const parts = [`${n} ${n === 1 ? 'page' : 'pages'}`]
    if (openedSize) parts.push(fmtBytes(openedSize))
    return parts.join(' · ')
  }, [pages.length, openedSize])

  const selTools = [
    { icon: RotateCw, label: 'Turn', run: () => S.rotate(sel, 90) },
    { icon: Trash2, label: 'Delete', run: () => del(sel) },
    { icon: FileOutput, label: 'Extract', run: () => openTool('extract') },
    { icon: Copy, label: 'Duplicate', run: () => S.duplicate(sel) },
    { icon: ArrowDownUp, label: 'Reverse', run: () => S.reverse(sel) },
    { icon: Signature, label: 'Mark up', run: () => openTool('markup') }
  ]
  const mainTools = [
    { icon: Plus, label: 'Add', run: () => onAdd() },
    { icon: ScanLine, label: 'Scan', run: () => onScan() },
    { icon: Signature, label: 'Sign', run: () => openTool('markup') },
    { icon: Minimize2, label: 'Compress', run: () => openTool('compress') },
    { icon: Scissors, label: 'Split', run: () => openTool('split') },
    { icon: MoreHorizontal, label: 'More', run: () => openTool('more') }
  ]

  return (
    <div className="ws">
      <header className="bar">
        <button className="icon-btn" onClick={onBack} aria-label="Close file and go home"><ArrowLeft size={20} /></button>
        <div className="title">
          <input aria-label="File name" value={title} onChange={e => setTitle(e.target.value)} onBlur={() => S.rename(title)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
          <span>{lock && <><Lock size={11} style={{ verticalAlign: -1 }} /> Password on · </>}{info}</span>
        </div>
        <button className="icon-btn" onClick={onRead} aria-label="Read" title="Read"><BookOpen size={19} /></button>
        <button className="icon-btn hide-sm" onClick={() => openTool('palette')} aria-label="Search tools" title="Search tools (Ctrl+K)"><Search size={19} /></button>
        <button className="icon-btn" onClick={S.undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={19} /></button>
        <button className="icon-btn" onClick={S.redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={19} /></button>
        {canShare() && <button className="icon-btn" onClick={() => openTool('share')} aria-label="Share"><Share2 size={19} /></button>}
        <button className="btn primary" onClick={() => openTool('save')} style={{ marginLeft: 4 }}><Download size={17} /><span className="hide-sm">Save</span></button>
      </header>

      <div className="body">
        <nav className="rail" aria-label="Tools">
          <h3>Pages</h3>
          <button onClick={() => onAdd(afterSel())}><Plus size={18} />Add files<kbd>Ctrl O</kbd></button>
          <button onClick={() => onScan(afterSel())}><ScanLine size={18} />Scan</button>
          <button onClick={() => S.insertBlank(afterSel() != null ? afterSel()! - 1 : pages.length - 1)}><FilePlus size={18} />Blank page</button>
          <button onClick={() => S.rotate(target(), -90)}><RotateCcw size={18} />Turn left<kbd>⇧R</kbd></button>
          <button onClick={() => S.rotate(target(), 90)}><RotateCw size={18} />Turn right<kbd>R</kbd></button>
          <button onClick={() => S.duplicate(sel)} disabled={!sel.size}><Copy size={18} />Duplicate</button>
          <button onClick={() => S.reverse(target())}><ArrowDownUp size={18} />Reverse order</button>
          <button onClick={() => del(sel)} disabled={!sel.size}><Trash2 size={18} />Delete<kbd>Del</kbd></button>
          <h3>Mark up</h3>
          <button onClick={() => openTool('markup')}><Signature size={18} />Sign and mark up</button>
          <button onClick={() => openTool('form')}><ClipboardList size={18} />Fill in a form</button>
          <button onClick={() => openTool('redact')}><EyeOff size={18} />Redact</button>
          <button onClick={() => openTool('numbers')}><Hash size={18} />Page numbers</button>
          <button onClick={() => openTool('watermark')}><Droplets size={18} />Watermark</button>
          <h3>Text and convert</h3>
          <button onClick={() => openTool('ocr')}><ScanText size={18} />Make text searchable</button>
          <button onClick={() => openTool('word')}><FileType2 size={18} />PDF to Word</button>
          <button onClick={() => openTool('text')}><FileText size={18} />PDF to text</button>
          <button onClick={() => openTool('recipes')}><ListOrdered size={18} />Recipes</button>
          <h3>Smart extras</h3>
          <button onClick={() => openTool('compare')}><GitCompare size={18} />Compare versions</button>
          <button onClick={() => openTool('smart')}><Sparkles size={18} />Summary and questions</button>
          <button onClick={() => openTool('cert')}><BadgeCheck size={18} />Certificate signature</button>
          <button onClick={() => openTool('pdfa')}><Archive size={18} />Archive copy (PDF/A)</button>
          <h3>File</h3>
          <button onClick={() => openTool('compress')}><Minimize2 size={18} />Compress</button>
          <button onClick={() => openTool('split')}><Scissors size={18} />Split</button>
          <button onClick={() => openTool('extract')} disabled={!sel.size}><FileOutput size={18} />Extract selected</button>
          <button onClick={() => openTool('images')}><ImageDown size={18} />Save as images</button>
          <button onClick={() => openTool('protect')}><LockKeyhole size={18} />{lock ? 'Password on' : 'Add password'}</button>
          <button onClick={() => openTool('info')}><Info size={18} />File details</button>
          <h3>Select</h3>
          <button onClick={() => S.setSelected(new Set(pages.map(p => p.key)))}><ListChecks size={18} />Select all<kbd>Ctrl A</kbd></button>
          <button onClick={() => S.setSelected(new Set())} disabled={!sel.size}><X size={18} />Clear selection<kbd>Esc</kbd></button>
        </nav>

        <div className={'scroll' + (selMode ? ' selmode' : '')} onClick={e => { if (e.target === e.currentTarget && fine) S.setSelected(new Set()) }}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd}>
            <SortableContext items={pages.map(p => p.key)} strategy={rectSortingStrategy}>
              <div className="grid" role="listbox" aria-multiselectable="true" aria-label="Pages. Drag to reorder.">
                {pages.map((p, i) => (
                  <PageCard key={p.key} page={p} src={sources[p.src]} n={i + 1} selected={sel.has(p.key)} width={width}
                    onActivate={activate} onToggle={toggle} onOpen={onView}
                    onRotate={k => S.rotate(new Set([k]), 90)} onDelete={k => del(new Set([k]))} />
                ))}
                <div className="card">
                  <button className="add-card" onClick={() => onAdd()}><Plus size={22} />Add files</button>
                  <span className="num">&nbsp;</span>
                </div>
              </div>
            </SortableContext>
          </DndContext>
        </div>
      </div>

      {selMode ? (
        <nav className="dock" aria-label="Selected pages">
          <span className="count">{sel.size} selected</span>
          {selTools.map(t => <button key={t.label} onClick={t.run}><t.icon size={20} />{t.label}</button>)}
          <button onClick={() => S.setSelected(new Set(pages.map(p => p.key)))}><CheckSquare size={20} />All</button>
          <button onClick={() => S.setSelected(new Set())} aria-label="Clear selection"><X size={20} />Done</button>
        </nav>
      ) : (
        <nav className="dock tools" aria-label="Tools">
          {mainTools.map(t => <button key={t.label} onClick={t.run} ><t.icon size={20} />{t.label}</button>)}
        </nav>
      )}
    </div>
  )
}
