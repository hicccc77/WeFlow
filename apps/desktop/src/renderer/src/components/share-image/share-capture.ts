import { captureSlice, sliceCount, sliceRect, sliceScrollDelta, type Box } from '../../features/annual/report-shell/report-export'

/**
 * A share image (聊天海报, AI 总结, AI 回复) → one PNG. The image is captured where
 * it sits in its window's scrolling preview, a viewport-tall slice at a time (the
 * 年度报告 capture), and the slices are stacked on a canvas. Chromium canvases stop
 * at 32767 px.
 */
export const MAX_SHARE_IMAGE_HEIGHT = 32_000

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function box(element: HTMLElement, inner = false): Box {
  const rect = element.getBoundingClientRect()
  return inner
    ? { top: rect.top + element.clientTop, left: rect.left + element.clientLeft, width: element.clientWidth, height: element.clientHeight }
    : { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
}

async function imagesSettled(element: HTMLElement, timeoutMs = 1500): Promise<void> {
  const pending = [...element.querySelectorAll('img')].filter(image => !image.complete)
  if (!pending.length) return
  await Promise.race([
    Promise.all(pending.map(image => new Promise<void>(resolve => {
      image.addEventListener('load', () => resolve(), { once: true })
      image.addEventListener('error', () => resolve(), { once: true })
    }))),
    wait(timeoutMs)
  ])
}

/** Every slice of `image` inside `scroller`, top to bottom; throws SHARE_IMAGE_CAPTURE_FAILED when one cannot be taken. */
export async function captureShareImage(scroller: HTMLElement, image: HTMLElement, capture: (rect: { x: number; y: number; width: number; height: number }) => Promise<Uint8Array>): Promise<Uint8Array[]> {
  const restore = scroller.scrollTop
  // Frames and the export state belong to the window showing the image.
  const doc = image.ownerDocument, view = doc.defaultView ?? window
  const frame = () => new Promise<void>(resolve => view.requestAnimationFrame(() => resolve()))
  doc.documentElement.dataset.reportExporting = 'true'
  try {
    await frame(); await frame()
    await imagesSettled(image)
    const slices = sliceCount(image.getBoundingClientRect().height, scroller.clientHeight)
    const images: Uint8Array[] = []
    for (let index = 0; index < slices; index++) {
      const data = await captureSlice({
        place: async () => {
          scroller.scrollTop += sliceScrollDelta(box(image), box(scroller, true), index)
          await frame(); await frame()
          await wait(120)
          await imagesSettled(image)
        },
        scrollTop: () => scroller.scrollTop,
        measure: () => sliceRect(box(image), box(scroller, true), index),
        capture
      })
      if (!data) throw new Error('SHARE_IMAGE_CAPTURE_FAILED')
      images.push(data)
    }
    return images
  } finally {
    delete doc.documentElement.dataset.reportExporting
    scroller.scrollTop = restore
  }
}

/** Stacks the slices into one PNG, as wide as the widest slice. */
export async function stitchShareImage(slices: readonly Uint8Array[]): Promise<Blob> {
  const bitmaps = await Promise.all(slices.map(data => createImageBitmap(new Blob([data as BlobPart], { type: 'image/png' }))))
  try {
    const width = Math.max(...bitmaps.map(bitmap => bitmap.width))
    const height = bitmaps.reduce((sum, bitmap) => sum + bitmap.height, 0)
    if (!width || !height) throw new Error('SHARE_IMAGE_CAPTURE_FAILED')
    if (height > MAX_SHARE_IMAGE_HEIGHT) throw new Error('SHARE_IMAGE_TOO_TALL')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('SHARE_IMAGE_CAPTURE_FAILED')
    let top = 0
    for (const bitmap of bitmaps) { context.drawImage(bitmap, 0, top); top += bitmap.height }
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('SHARE_IMAGE_CAPTURE_FAILED')), 'image/png'))
  } finally {
    for (const bitmap of bitmaps) bitmap.close()
  }
}
