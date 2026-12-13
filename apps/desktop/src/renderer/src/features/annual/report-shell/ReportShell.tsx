import { MotionDialog } from '../../../components/ui/motion'
import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { ImageDown, RefreshCcw, X } from 'lucide-react'
import { OverlaySuppressedContext } from '../../../components/ui/overlay/suppress'
import { Select } from '../../../components/ui/select/Select'
import { Tooltip } from '../../../components/ui/tooltip/Tooltip'
import { TruncatedText } from '../../../components/ui/tooltip/TruncatedText'
import { finishedAtText } from '../../analytics/aggregate-report'
import { parsePeriod, periodSelectOptions, periodValue, type ReportPeriod, type YearCounts } from '../report-period'
import { ChapterFolioContext } from './chapter-context'
import { chapterDomId, type ChapterMeta } from './Chapter'
import { ChapterDots } from './ChapterDots'
import { exportOutcomeCopy, exportProgressCopy } from './report-export'
import { useActiveChapter } from './use-active-chapter'
import { useReportExport } from './use-report-export'
import './report-shell.css'
import './report-scenes.css'

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * The frame both reports share, over the whole window like WeFlow's report: a native modal
 * <dialog> covers the sidebar and the page that opened it, which stay mounted and inert
 * underneath, so ✕ or Esc returns to them as they were. On top (outside the exported
 * scroller): the heading and its year switcher, when the report was generated, 导出图片,
 * 重新生成 and ✕. Below, readable,
 * vertically scrolling chapters (no scroll-jacking, no scrollbar) with a dot per chapter
 * down the right edge. `status` sits above the chapters and replaces them while the report
 * runs or failed. While images are exported every tooltip, menu and hint is suppressed, Esc
 * stops the export instead of closing, and each chapter shows its folio.
 */
export function ReportShell({ kind, heading, title, period, years, counts, onPeriodChange, onClose, onRegenerate, regenerating, generatedAt, chapters, folderName, actions, status, children }: {
  kind: 'annual' | 'dual'
  /** The toolbar heading, e.g. "年度报告" or "与阿甲的双人报告". */
  heading: string
  /** The report's full title, e.g. "2025 年度报告": the folio of exported images and the dialog's name. */
  title: string
  period: ReportPeriod
  years: readonly number[]
  counts: YearCounts
  onPeriodChange(period: ReportPeriod): void
  onClose(): void
  onRegenerate?(): void
  regenerating: boolean
  /** When the shown report was generated (it may be kept from an earlier session); null hides it. */
  generatedAt?: number | null
  /** The rendered chapters, in order; empty until the report is ready. */
  chapters: readonly ChapterMeta[]
  folderName: string
  actions?: ReactNode
  status?: ReactNode
  children?: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const exportButton = useRef<HTMLButtonElement>(null)
  const [active, setActive] = useActiveChapter(scroller, chapters.map(chapter => chapter.id))
  const exporter = useReportExport({ container: scroller, chapters, folderName })
  const exporting = exporter.state.running
  const options = useMemo(() => periodSelectOptions(years, period, counts), [years, period, counts])
  const folio = useMemo(() => ({ title, total: chapters.length }), [title, chapters.length])
  const generated = chapters.length ? finishedAtText(generatedAt ?? null) : null
  // Opening focuses the report itself, so the keys scroll it straight away. React's autoFocus
  // never writes the attribute, so the dialog's autofocus delegate is marked here. Layout
  // cleanup runs before React detaches the portal, so close() still sees a modal dialog and
  // returns focus to whatever opened the report.
  useLayoutEffect(() => {
    const element = dialog.current
    scroller.current?.setAttribute('autofocus', '')
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  useLayoutEffect(() => {
    const root = scroller.current
    if (root) root.scrollTop = 0
  }, [period])
  // The browser may also shut the dialog by itself (Esc repeated without other input between),
  // and its close event comes after ours; leaving twice would take a 双人报告 past its friend
  // list to the home cards.
  const closing = useRef(false)
  const close = () => {
    if (closing.current) return
    closing.current = true
    onClose()
  }
  // When an export ends, focus returns to 导出图片 (the button that started it is unmounted meanwhile).
  const wasExporting = useRef(false)
  useEffect(() => {
    if (wasExporting.current && !exporting) exportButton.current?.focus({ preventScroll: true })
    wasExporting.current = exporting
  }, [exporting])
  const select = (id: string) => {
    // A scroll during 导出图片 would move the slice being captured.
    if (exporting) return
    const element = scroller.current?.querySelector<HTMLElement>(`#${chapterDomId(id)}`)
    if (!element) return
    setActive(id)
    element.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    element.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  }
  return createPortal(<MotionDialog ref={dialog} className="report-dialog" aria-label={title}
    onCancel={(event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault()
      if (exporting) exporter.cancel()
      else close()
    }}
    // StrictMode's remount re-opens the element before the cleanup's queued close event
    // arrives; a forced close while images export reopens it, as the export still runs.
    onClose={(event: SyntheticEvent<HTMLDialogElement>) => {
      if (event.currentTarget.open) return
      if (exporting) event.currentTarget.showModal()
      else close()
    }}
    onKeyDown={(event: KeyboardEvent<HTMLDialogElement>) => event.stopPropagation()}>
    <OverlaySuppressedContext.Provider value={exporting}>
      <div className="report-shell" data-report-kind={kind} data-exporting={exporting ? 'true' : undefined}>
        <div className="report-toolbar">
          <div className="report-toolbar-heading">
            <TruncatedText as="h1" focusable className="report-toolbar-title" text={heading} />
            <span className="report-toolbar-dot" aria-hidden="true">·</span>
            <Select variant="quiet" size="lg" label="切换年份" value={periodValue(period)} options={options} disabled={exporting}
              onChange={value => onPeriodChange(parsePeriod(value))} />
          </div>
          <div className="report-toolbar-actions">
            {!exporting && generated && <span className="report-generated" role="status">生成于 {generated}</span>}
            {exporting && <>
              <span className="report-export-progress" role="status">{exportProgressCopy(exporter.state.done, exporter.state.total)}</span>
              <button type="button" className="analytics-button" onClick={exporter.cancel}><X size={14} aria-hidden="true" />取消导出</button>
            </>}
            {!exporting && actions}
            {!exporting && exporter.supported && chapters.length > 0 && <button ref={exportButton} type="button" className="analytics-button" onClick={exporter.start}>
              <ImageDown size={14} aria-hidden="true" />导出图片
            </button>}
            {onRegenerate && <button type="button" className="analytics-button" disabled={regenerating || exporting} onClick={onRegenerate}>
              <RefreshCcw size={14} aria-hidden="true" />重新生成
            </button>}
            <span className="report-toolbar-divider" aria-hidden="true" />
            <Tooltip content="关闭（Esc）" placement="bottom" describe={false}>
              <button type="button" className="report-close" aria-label="关闭" aria-keyshortcuts="Escape" disabled={exporting} onClick={close}>
                <X size={18} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>
        {exporter.state.outcome && <div className={exporter.state.outcome.kind === 'failed' || exporter.state.outcome.kind === 'partial' ? 'analytics-error report-export-outcome' : 'analytics-notice report-export-outcome'}
          data-tone={exporter.state.outcome.kind === 'failed' || exporter.state.outcome.kind === 'partial' ? undefined : 'info'} role="status">
          <p>{exportOutcomeCopy(exporter.state.outcome)}{exporter.state.outcome.kind === 'failed' && <code> {exporter.state.outcome.code}</code>}</p>
          <button type="button" className="analytics-button" onClick={exporter.dismiss}>知道了</button>
        </div>}
        <div className="report-body">
          <div className="report-scroll" ref={scroller} tabIndex={-1} inert={exporting}>
            <div className="report-status">{status}</div>
            <ChapterFolioContext.Provider value={folio}>
              {children && <div className="report-chapters">{children}</div>}
            </ChapterFolioContext.Provider>
          </div>
          {chapters.length > 0 && <ChapterDots chapters={chapters} active={active} disabled={exporting} onSelect={select} />}
        </div>
      </div>
    </OverlaySuppressedContext.Provider>
  </MotionDialog>, document.body)
}
