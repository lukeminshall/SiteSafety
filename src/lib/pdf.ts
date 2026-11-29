// Turns a page of a PDF drawing into an image, in the browser, so it is stored
// and shown exactly like an image upload. Loaded only when someone picks a PDF.
import type { PDFDocumentProxy } from 'pdfjs-dist'

export async function openPdf(file: File): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
}

// Render at up to 3200 px on the long side: sharp enough to zoom into, small
// enough to store. Steps down if the result is still too big.
export async function pageToImage(doc: PDFDocumentProxy, n: number): Promise<{ url: string; ratio: number }> {
  const page = await doc.getPage(n)
  const base = page.getViewport({ scale: 1 })
  let side = 3200
  for (let i = 0; i < 5; i++) {
    const vp = page.getViewport({ scale: side / Math.max(base.width, base.height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    const url = canvas.toDataURL('image/jpeg', 0.86)
    if (url.length < 4_000_000) return { url, ratio: vp.height / vp.width }
    side = Math.round(side * 0.75)
  }
  throw new Error('drawing-too-large')
}
