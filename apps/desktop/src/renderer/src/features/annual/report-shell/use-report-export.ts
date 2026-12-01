import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ReportImageFile } from '../../../../../shared/aggregate-analysis'
import { detailFailureCode } from '../../../detail-workflow'
import type { ChapterMeta } from './Chapter'
import { captureSlice, chapterFileName, sliceCount, sliceRect, sliceScrollDelta, type Box, type ExportOutcome } from './report-export'

const CANCELED = 'REPORT_EXPORT_CANCELED'
/** Nothing could be captured, so there is nothing to save. */
const FAILED = 'REPORT_EXPORT_FAILED'
/** Longest wait for a chapter's images (avatars) to finish loading before its capture. */
const IMAGE_WAIT_MS = 1500
/** Extra settle time after scrolling, for lazy avatars that start loading once visible. */
const SETTLE_MS = 250

export type ExportState = { running: boolean; done: number; total: number; outcome: ExportOutcome | null }

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

/**
 * `:root[data-report-exporting='true']` hides every tooltip and menu (overlay.css) and stops
 * chart transitions (charts.css) for the whole document while images are captured.
 */
function markExporting(on: boolean) {
  if (on) document.documentElement.dataset.reportExporting = 'true'
  else delete document.documentElement.dataset.reportExporting
}
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** The visible content area of the scrolling element, in window coordinates. */
function viewportBox(root: HTMLElement): Box {
  const rect = root.getBoundingClientRect()
  return { top: rect.top + root.clientTop, left: rect.left + root.clientLeft, width: root.clientWidth, height: root.clientHeight }
}

function elementBox(element: HTMLElement): Box {
  const rect = element.getBoundingClientRect()
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
}

/** Waits until the images inside `element` have loaded (or failed), at most IMAGE_WAIT_MS. */
async function imagesSettled(element: HTMLElement): Promise<void> {
  const pending = [...element.querySelectorAll('img')].filter(image => !image.complete)
  if (!pending.length) return
  await Promise.race([
    Promise.all(pending.map(image => new Promise<void>(resolve => {
      image.addEventListener('load', () => resolve(), { once: true })
      image.addEventListener('error', () => resolve(), { once: true })
    }))),
    wait(IMAGE_WAIT_MS)
  ])
}

/**
 * 导出图片: scrolls each chapter into view, captures its box (viewport-tall
 * slices for tall chapters) through `reportExport.capture`, then hands every
 * PNG to `reportExport.save`. Hidden when the bridge lacks the methods.
 */
export function useReportExport({ container, chapters, folderName }: {
  container: RefObject<HTMLElement | null>
  chapters: readonly ChapterMeta[]
  folderName: string
}) {
  const bridge = window.weflowLite.analysis?.reportExport
  const supported = typeof bridge?.capture === 'function' && typeof bridge.save === 'function'
  const [state, setState] = useState<ExportState>({ running: false, done: 0, total: 0, outcome: null })
  const controller = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // Leaving mid-export must not leave the whole app in export mode until the run notices.
      if (controller.current) markExporting(false)
      controller.current?.abort()
    }
  }, [])
  const update = (change: Partial<ExportState>) => { if (mounted.current) setState(current => ({ ...current, ...change })) }

  const start = async () => {
    const api = window.weflowLite.analysis?.reportExport
    const root = container.current
    if (!api || !root || controller.current || !chapters.length) return
    const run = new AbortController()
    controller.current = run
    const check = () => { if (run.signal.aborted) throw new Error(CANCELED) }
    const restore = root.scrollTop
    // Before the first frame: no tooltip, menu, hover state or focus ring may reach an image.
    markExporting(true)
    const focused = root.ownerDocument.activeElement
    if (focused instanceof HTMLElement && root.contains(focused)) focused.blur()
    update({ running: true, done: 0, total: chapters.length, outcome: null })
    let outcome: ExportOutcome
    try {
      // Let export mode render first (folios shown, hint icons and hover states hidden).
      await frame(); await frame()
      const files: ReportImageFile[] = []
      // Images that could not be captured; the outcome names them instead of a clean 已导出.
      let missing = 0
      for (const [index, chapter] of chapters.entries()) {
        check()
        update({ done: index })
        const element = root.querySelector<HTMLElement>(`[data-report-chapter="${CSS.escape(chapter.id)}"]`)
        if (!element) { missing += 1; continue }
        const slices = sliceCount(element.getBoundingClientRect().height, root.clientHeight)
        for (let slice = 0; slice < slices; slice++) {
          const data = await captureSlice({
            place: async () => {
              root.scrollTop += sliceScrollDelta(elementBox(element), viewportBox(root), slice)
              await frame(); await frame()
              await wait(SETTLE_MS)
              await imagesSettled(element)
              check()
            },
            scrollTop: () => root.scrollTop,
            measure: () => sliceRect(elementBox(element), viewportBox(root), slice),
            capture: rect => api.capture(rect)
          })
          check()
          if (data) files.push({ name: chapterFileName(index, chapter.title, slice, slices), data })
          else missing += 1
        }
      }
      check()
      update({ done: chapters.length })
      if (!files.length) throw new Error(FAILED)
      const result = await api.save(folderName, files)
      outcome = !result.saved ? { kind: 'dismissed' }
        : missing ? { kind: 'partial', directory: result.directory, missing }
        : { kind: 'saved', directory: result.directory }
    } catch (error) {
      outcome = run.signal.aborted ? { kind: 'canceled' } : { kind: 'failed', code: detailFailureCode(error, FAILED) }
    } finally {
      if (controller.current === run) controller.current = null
      markExporting(false)
      root.scrollTop = restore
    }
    update({ running: false, outcome })
  }

  return {
    supported, state,
    start: () => { void start() },
    cancel: () => controller.current?.abort(),
    dismiss: () => update({ outcome: null })
  }
}
