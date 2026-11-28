import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import type { Site } from '@/lib/types'

export function Pill({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'info' | 'mute' | 'acc'; children: ReactNode }) {
  return <span className={`pill p-${tone}`}>{children}</span>
}

export function SiteTag({ site }: { site?: Site }) {
  if (!site) return null
  return <span className="row" style={{ gap: 6 }}><span className="dot" style={{ background: site.colour }} />{site.short_name}</span>
}

export function Modal({ title, kicker, onClose, children, wide }: { title: ReactNode; kicker?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button.pri')?.focus()
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="overlay open" role="dialog" aria-modal="true" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" ref={ref} style={wide ? { width: 'min(860px, 100%)' } : undefined}>
        <div className="modal-h">
          <div>{kicker && <p className="mono muted">{kicker}</p>}<h2>{title}</h2></div>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Field({ id, label, children, hint }: { id: string; label: string; children: ReactNode; hint?: string }) {
  return <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <span className="muted" style={{ fontSize: 13 }}>{hint}</span>}</div>
}

export function Qr({ text, size = 160, label }: { text: string; size?: number; label: string }) {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  const n = q.getModuleCount(), cells: string[] = []
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) cells.push(`M${c} ${r}h1v1h-1z`)
  return (
    <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" />
      <path d={cells.join('')} fill="#15212B" />
    </svg>
  )
}

// ---------- Toasts ----------
const ToastCtx = createContext<(t: string) => void>(() => undefined)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState(''), [show, setShow] = useState(false), t = useRef<number>()
  const toast = useCallback((m: string) => { setMsg(m); setShow(true); window.clearTimeout(t.current); t.current = window.setTimeout(() => setShow(false), 2600) }, [])
  return <ToastCtx.Provider value={toast}>{children}<div className={`toast ${show ? 'show' : ''}`} role="status">{msg}</div></ToastCtx.Provider>
}
export const useToast = () => useContext(ToastCtx)

export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p> }

// ---------- Page header: what this is, for where, and the figures that matter ----------
export interface Stat { label: string; value: number | string; tone?: 'ok' | 'warn' | 'bad' }
export function PageHead({ kicker, title, meta, stats, children }: { kicker?: ReactNode; title: ReactNode; meta?: ReactNode; stats?: Stat[]; children?: ReactNode }) {
  return (
    <header className="board-head">
      <div>
        {kicker && <p className="kicker">{kicker}</p>}
        <h1>{title}</h1>
        {meta && <p className="meta">{meta}</p>}
      </div>
      <div className="head-right">
        {stats && <dl className="stats">{stats.map(s => <div key={s.label} className={s.value && s.tone ? s.tone : ''}><dt>{s.label}</dt><dd className="num">{s.value}</dd></div>)}</dl>}
        {children && <div className="row head-actions">{children}</div>}
      </div>
    </header>
  )
}
