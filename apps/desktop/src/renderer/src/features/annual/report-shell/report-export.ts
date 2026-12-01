import type { ReportCaptureRect } from '../../../../../shared/aggregate-analysis.ts'

/**
 * Pure geometry for 导出图片: each chapter is captured where it sits in the
 * scrolling area; a chapter taller than the visible area is cut into
 * viewport-tall slices, each scrolled into view before its capture.
 */

export type Box = { top: number; left: number; width: number; height: number }

/** How many viewport-tall slices a chapter needs (at least one). */
export function sliceCount(chapterHeight: number, viewportHeight: number): number {
  if (!(viewportHeight > 0) || !(chapterHeight > 0)) return 1
  return Math.max(1, Math.ceil((chapterHeight - 0.5) / viewportHeight))
}

/**
 * How far to scroll the container so slice `index` starts at the top of the
 * visible area: the chapter's offset from the viewport plus the slice offset.
 */
export const sliceScrollDelta = (chapter: Box, viewport: Box, index: number) => chapter.top - viewport.top + index * viewport.height

/**
 * The window region (CSS pixels) of slice `index` after scrolling: that slice
 * of the chapter, clipped to the visible area and rounded to whole pixels.
 * Null when nothing of it is on screen.
 */
export function sliceRect(chapter: Box, viewport: Box, index: number): ReportCaptureRect | null {
  const sliceTop = chapter.top + index * viewport.height
  const sliceBottom = Math.min(chapter.top + chapter.height, sliceTop + viewport.height)
  const top = Math.max(sliceTop, viewport.top)
  const bottom = Math.min(sliceBottom, viewport.top + viewport.height)
  const left = Math.max(chapter.left, viewport.left)
  const right = Math.min(chapter.left + chapter.width, viewport.left + viewport.width)
  const x = Math.round(left), y = Math.round(top)
  const width = Math.round(right) - x, height = Math.round(bottom) - y
  return width >= 1 && height >= 1 ? { x, y, width, height } : null
}

/** "01-概览.png", or "04-什么时候最常聊天-2.png" for the second slice of a tall chapter. */
export function chapterFileName(index: number, title: string, slice: number, slices: number): string {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  return `${String(index + 1).padStart(2, '0')}-${name}${slices > 1 ? `-${slice + 1}` : ''}.png`
}

/** Attempts per slice when the view moves between measuring a slice and the end of its capture. */
export const SLICE_ATTEMPTS = 3

/**
 * One slice: put it in place and let it settle, measure it, capture it, and
 * keep the image only when the scroll position held still from the
 * measurement to the end of the capture. Otherwise (a stray click, focus
 * moving into a chapter) the image may show other content, so the slice is
 * put back in place and taken again. Null when no attempt gave a clean image
 * or the slice never came on screen; the export then reports it missing.
 */
export async function captureSlice<T>(steps: {
  place(): Promise<void>
  scrollTop(): number
  measure(): ReportCaptureRect | null
  capture(rect: ReportCaptureRect): Promise<T>
}, attempts = SLICE_ATTEMPTS): Promise<T | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    await steps.place()
    const top = steps.scrollTop()
    const rect = steps.measure()
    if (!rect) continue
    const data = await steps.capture(rect)
    if (steps.scrollTop() === top) return data
  }
  return null
}

/** "正在导出 3/11". */
export const exportProgressCopy = (done: number, total: number) => `正在导出 ${Math.min(done + 1, total)}/${total}`

/** 'partial': saved, but `missing` images (slices or chapters) could not be captured. */
export type ExportOutcome = { kind: 'saved'; directory?: string } | { kind: 'partial'; directory?: string; missing: number } | { kind: 'dismissed' } | { kind: 'canceled' } | { kind: 'failed'; code: string }

/** The line shown after an export ends. */
export function exportOutcomeCopy(outcome: ExportOutcome): string {
  if (outcome.kind === 'saved') return outcome.directory ? `已导出到 ${outcome.directory}` : '已导出图片。'
  if (outcome.kind === 'partial') return `${outcome.directory ? `已导出到 ${outcome.directory}` : '已导出图片'}，但有 ${outcome.missing} 张没能截取，可以重新导出。`
  if (outcome.kind === 'dismissed') return '没有选择保存位置，图片未保存。'
  if (outcome.kind === 'canceled') return '已取消导出。'
  return '导出失败，请稍后重试。'
}
