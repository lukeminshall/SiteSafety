import { useEffect, useRef, useState, type ReactNode } from 'react'

const MIN = 1, MAX = 6
const clamp = (z: number) => Math.min(MAX, Math.max(MIN, z))

// A frame that zooms and pans whatever drawing is inside it. The content is
// laid out wider (not scaled), so markers and labels keep their size.
//  - buttons, or Ctrl/Cmd and scroll (a trackpad pinch sends the same)
//  - two-finger pinch on touch screens, one finger to move around
//  - drag with the mouse to move around (switch off with pan={false}, e.g. when drawing boxes)
//  - double-click to zoom in at that point
export function ZoomFrame({ aspect, children, pan = true }: { aspect: string; children: ReactNode; pan?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [z, setZ] = useState(1)
  const zr = useRef(1)
  zr.current = z

  const zoomAt = (next: number, px?: number, py?: number) => {
    const el = box.current, nz = clamp(next)
    if (!el || nz === zr.current) return
    const r = el.getBoundingClientRect()
    const x = px ?? r.width / 2, y = py ?? r.height / 2
    const fx = (el.scrollLeft + x) / el.scrollWidth, fy = (el.scrollTop + y) / el.scrollHeight
    zr.current = nz
    setZ(nz)
    requestAnimationFrame(() => { el.scrollLeft = fx * el.scrollWidth - x; el.scrollTop = fy * el.scrollHeight - y })
  }

  // Ctrl/Cmd + wheel, and trackpad pinch, zoom about the pointer.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(zr.current * Math.exp(-e.deltaY * 0.003), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  // Mouse drag to pan; two-finger pinch to zoom.
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<{ x: number; y: number; l: number; t: number; moved: boolean } | null>(null)
  const pinch = useRef<{ d: number; z: number } | null>(null)
  const dist = () => { const [a, b] = [...pts.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }
  const down = (e: React.PointerEvent) => {
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.current.size === 2) { pinch.current = { d: dist(), z: zr.current }; drag.current = null; return }
    if (pan && e.pointerType === 'mouse' && e.button === 0 && zr.current > 1 && box.current) {
      drag.current = { x: e.clientX, y: e.clientY, l: box.current.scrollLeft, t: box.current.scrollTop, moved: false }
    }
  }
  const move = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const el = box.current
    if (!el) return
    if (pinch.current && pts.current.size === 2) {
      const [a, b] = [...pts.current.values()], r = el.getBoundingClientRect()
      zoomAt(pinch.current.z * (dist() / pinch.current.d), (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top)
      return
    }
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true
    if (d.moved) { el.scrollLeft = d.l - (e.clientX - d.x); el.scrollTop = d.t - (e.clientY - d.y) }
  }
  const up = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId)
    if (pts.current.size < 2) pinch.current = null
    if (drag.current?.moved) {
      // Swallow the click that ends a drag, so panning does not select an area.
      const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault() }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
    }
    drag.current = null
  }
  const dbl = (e: React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect()
    zoomAt(zr.current * 2, e.clientX - r.left, e.clientY - r.top)
  }

  return (
    <div className="zoomframe">
      <div className={`zoombox ${z > 1 && pan ? 'grab' : ''}`} ref={box} style={{ aspectRatio: aspect }}
        onPointerDownCapture={down} onPointerMoveCapture={move} onPointerUpCapture={up} onPointerCancelCapture={up} onDoubleClick={pan ? dbl : undefined}>
        <div className="zoominner" style={{ width: `${z * 100}%` }}>{children}</div>
      </div>
      <div className="zoomctl" role="group" aria-label="Zoom">
        <button onClick={() => zoomAt(zr.current / 1.5)} disabled={z <= MIN} aria-label="Zoom out">−</button>
        <span className="num" aria-live="polite">{Math.round(z * 100)}%</span>
        <button onClick={() => zoomAt(zr.current * 1.5)} disabled={z >= MAX} aria-label="Zoom in">+</button>
        <button className="fit" onClick={() => { zr.current = 1; setZ(1) }} disabled={z === 1}>Fit</button>
      </div>
    </div>
  )
}
