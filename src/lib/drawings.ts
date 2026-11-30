import { useEffect, useState } from 'react'
import { useSession } from '@/app/session'
import type { Drawing, Snapshot } from './types'

// Drawing images live in file storage, not the snapshot. Each is looked up
// once per version (a time-limited link when live) and kept for the page's life.
const cache = new Map<string, Promise<string | null>>()

export function useDrawingImage(d: Drawing | undefined | null): string | null {
  const { rpc, files } = useSession()
  const key = d ? `${d.id}:${d.updated_at}:${d.image_path ?? ''}` : ''
  const [url, setUrl] = useState<string | null>(d?.image ?? null)
  useEffect(() => {
    if (!d) { setUrl(null); return }
    if (d.image) { setUrl(d.image); return }
    let live = true
    // From file storage; older drawings stored inline come from drawing_image().
    const load = d.image_path ? files.url(d.image_path) : rpc<string | null>('drawing_image', { p_drawing: d.id })
    if (!cache.has(key)) cache.set(key, load.catch(() => { cache.delete(key); return null }))
    void cache.get(key)!.then(u => { if (live) setUrl(u) })
    return () => { live = false }
  }, [key]) // refetch only when the drawing or its version changes
  return url
}

export const drawingsFor = (snap: Snapshot, siteId: string) => snap.drawings.filter(d => d.site_id === siteId).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
