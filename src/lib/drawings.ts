import { useEffect, useState } from 'react'
import { useSession } from '@/app/session'
import type { Drawing, Snapshot } from './types'

// Drawing images can be megabytes, so they are not in the snapshot. Each is
// fetched once per version and kept for the life of the page.
const cache = new Map<string, Promise<string | null>>()

export function useDrawingImage(d: Drawing | undefined | null): string | null {
  const { rpc } = useSession()
  const key = d ? `${d.id}:${d.updated_at}` : ''
  const [url, setUrl] = useState<string | null>(d?.image ?? null)
  useEffect(() => {
    if (!d) { setUrl(null); return }
    if (d.image) { setUrl(d.image); return }
    let live = true
    if (!cache.has(key)) cache.set(key, rpc<string | null>('drawing_image', { p_drawing: d.id }).catch(() => { cache.delete(key); return null }))
    void cache.get(key)!.then(u => { if (live) setUrl(u) })
    return () => { live = false }
  }, [key]) // refetch only when the drawing or its version changes
  return url
}

export const drawingsFor = (snap: Snapshot, siteId: string) => snap.drawings.filter(d => d.site_id === siteId).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
