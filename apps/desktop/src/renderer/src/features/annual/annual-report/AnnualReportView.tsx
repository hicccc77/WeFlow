import { MotionDialog } from '../../../components/ui/motion'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCcw, X } from 'lucide-react'
import type { ReportImageFile, WeFlowLiteAnnualReportV2 } from '../../../../../shared/aggregate-analysis'
import { Select } from '../../../components/ui/select/Select'
import { AnnualSettings } from '../home/AnnualSettings'
import { usePerson } from '../hooks/use-person'
import { useReportRun } from '../hooks/use-report-run'
import { annualFolderName, annualTitle, parsePeriod, periodSelectOptions, periodValue, type ReportPeriod, type YearCounts } from '../report-period'
import { reportFailureMessage } from '../report-shell/run-copy'
import { publicDiagnosticCode } from '../../../diagnostics'
import { reportPartialFailure } from './annual-chapters'
import './annual-window.css'

const TOTAL_SCENES = 11

const SCENE_NAMES = [
  'THE_ARCHIVE',
  'VOLUME',
  'NOCTURNE',
  'GRAVITY_CENTERS',
  'TIME_WAVEFORM',
  'MUTUAL_RESONANCE',
  'SOCIAL_KINETICS',
  'THE_SPARK',
  'FADING_SIGNALS',
  'LEXICON',
  'EXTRACTION'
] as const

const COLOR = {
  accentGold: 'var(--c-gold-strong)',
  accentSoft: 'rgba(var(--c-gold-rgb), 0.58)',
  accentMuted: 'rgba(var(--c-gold-rgb), 0.48)',
  textStrong: 'var(--c-text-bright)',
  textSoft: 'var(--c-text-soft)',
  textMuted: 'var(--c-text-muted)',
  textFaint: 'var(--c-text-faint)',
  paperInk: 'var(--c-paper-ink)',
  paperMuted: 'var(--c-paper-muted)'
} as const

const WORD_CLOUD_STYLES = [
  { left: '25vw', top: '25vh', fontSize: 'clamp(3rem, 7vw, 5rem)', color: 'rgba(250,250,248,0.96)', delay: '0.1s', floatDelay: '0s', targetOp: 0.96 },
  { left: '72vw', top: '30vh', fontSize: 'clamp(2rem, 5vw, 4rem)', color: 'rgba(250,250,248,0.78)', delay: '0.2s', floatDelay: '-1s', targetOp: 0.78 },
  { left: '15vw', top: '55vh', fontSize: 'clamp(2.5rem, 6vw, 4.5rem)', color: 'rgba(200,170,120,0.72)', delay: '0.3s', floatDelay: '-2.5s', targetOp: 0.72 },
  { left: '78vw', top: '60vh', fontSize: 'clamp(1.5rem, 3.5vw, 3rem)', color: 'rgba(250,250,248,0.62)', delay: '0.4s', floatDelay: '-1.5s', targetOp: 0.62 },
  { left: '45vw', top: '75vh', fontSize: 'clamp(1.2rem, 3vw, 2.5rem)', color: 'rgba(200,170,120,0.58)', delay: '0.5s', floatDelay: '-3s', targetOp: 0.58 },
  { left: '55vw', top: '15vh', fontSize: 'clamp(1.5rem, 3vw, 2.5rem)', color: 'rgba(250,250,248,0.52)', delay: '0.6s', floatDelay: '-0.5s', targetOp: 0.52 },
  { left: '12vw', top: '80vh', fontSize: 'clamp(1rem, 2vw, 1.8rem)', color: 'rgba(250,250,248,0.42)', delay: '0.7s', floatDelay: '-1.2s', targetOp: 0.42 },
  { left: '35vw', top: '45vh', fontSize: 'clamp(2.2rem, 5vw, 4rem)', color: 'rgba(250,250,248,0.82)', delay: '0.8s', floatDelay: '-0.8s', targetOp: 0.82 },
  { left: '85vw', top: '82vh', fontSize: 'clamp(0.9rem, 1.5vw, 1.5rem)', color: 'rgba(200,170,120,0.34)', delay: '0.9s', floatDelay: '-2.1s', targetOp: 0.34 },
  { left: '60vw', top: '50vh', fontSize: 'clamp(1.8rem, 4vw, 3.5rem)', color: 'rgba(250,250,248,0.64)', delay: '1s', floatDelay: '-0.3s', targetOp: 0.64 },
  { left: '45vw', top: '35vh', fontSize: 'clamp(1rem, 2vw, 1.8rem)', color: 'rgba(250,250,248,0.38)', delay: '1.1s', floatDelay: '-1.8s', targetOp: 0.38 },
  { left: '30vw', top: '65vh', fontSize: 'clamp(1.4rem, 2.5vw, 2.2rem)', color: 'rgba(200,170,120,0.46)', delay: '1.2s', floatDelay: '-2.7s', targetOp: 0.46 }
] as const

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const waitForNextPaint = () => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
})

function DecodeText({ value, active }: { value: string | number; active: boolean }) {
  const strVal = String(value)
  const [display, setDisplay] = useState(strVal)
  const decodedRef = useRef(false)

  useEffect(() => {
    setDisplay(strVal)
  }, [strVal])

  useEffect(() => {
    if (!active) {
      decodedRef.current = false
      return
    }
    if (decodedRef.current) return
    decodedRef.current = true

    const chars = '018X-/#*'
    let iter = 0
    const inv = setInterval(() => {
      setDisplay(strVal.split('').map((c, i) => {
        if (c === ',' || c === ' ' || c === ':') return c
        if (i < iter) return strVal[i]
        return chars[Math.floor(Math.random() * chars.length)]
      }).join(''))

      if (iter >= strVal.length) {
        clearInterval(inv)
        setDisplay(strVal)
      }
      iter += 1 / 3
    }, 35)

    return () => clearInterval(inv)
  }, [active, strVal])

  return <>{display.length > 0 ? display : value}</>
}

function FriendLabel({ accountId, conversationId, reportedName }: {
  accountId: string
  conversationId: string | null | undefined
  reportedName?: string | null
}) {
  const person = usePerson(accountId, conversationId, reportedName ?? '')
  return <>{person.name}</>
}

function WaveformCompanionNode({ accountId, item, index, total }: {
  accountId: string
  item: WeFlowLiteAnnualReportV2['monthlyCompanions'][number]
  index: number
  total: number
}) {
  const person = usePerson(accountId, item.conversationId, item.displayName ?? '')
  const leftPos = total > 1 ? (index / (total - 1)) * 100 : 50
  const isTop = index % 2 === 0
  const isRightSide = index >= Math.ceil(total / 2)
  const heightVariation = 12 + (Math.sin(index * 1.5) * 6)
  const alignStyle = isRightSide
    ? { right: '10px', alignItems: 'flex-end', textAlign: 'right' as const }
    : { left: '10px', alignItems: 'flex-start', textAlign: 'left' as const }
  const periodLabel = item.period.length === 7 && item.period[4] === '-'
    ? item.period.slice(5, 7)
    : item.period

  return (
    <div
      className="reveal-wrap float-el"
      style={{ position: 'absolute', left: `${leftPos}%`, top: 0, width: '1px', height: '1px', overflow: 'visible', animationDelay: `${-(index % 4) * 0.5}s` }}
    >
      <div
        className={`reveal-inner delay-${(index % 5) + 1}`}
        style={{
          position: 'absolute',
          left: '0px',
          top: isTop ? `-${heightVariation}vh` : '0px',
          width: '1px',
          height: `${heightVariation}vh`,
          background: isTop
            ? 'linear-gradient(to top, rgba(184,148,90,0.34), transparent)'
            : 'linear-gradient(to bottom, rgba(184,148,90,0.34), transparent)'
        }}
      />
      <div
        className={`reveal-inner delay-${(index % 5) + 1}`}
        style={{
          position: 'absolute',
          left: '-2.5px',
          top: '-2.5px',
          width: '6px',
          height: '6px',
          borderRadius: '50%',
          background: 'rgba(184,148,90,0.72)',
          boxShadow: '0 0 10px rgba(184,148,90,0.34)'
        }}
      />
      <div
        className={`reveal-inner delay-${(index % 5) + 1}`}
        style={{
          position: 'absolute',
          ...alignStyle,
          top: isTop ? `-${heightVariation + 2}vh` : `${heightVariation}vh`,
          transform: 'translateY(-50%)',
          display: 'flex',
          flexDirection: 'column',
          width: '20vw'
        }}
      >
        <div className="mono num-display" style={{ fontSize: '0.9rem', color: COLOR.textFaint, marginBottom: '4px', letterSpacing: '0.1em' }}>
          {periodLabel}
        </div>
        <div className="serif" style={{ fontSize: 'clamp(1rem, 2vw, 1.4rem)', color: COLOR.textStrong, letterSpacing: '0.05em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
          {person.name}
        </div>
        <div className="mono num-display" style={{ fontSize: '0.65rem', color: COLOR.textMuted, marginTop: '4px', letterSpacing: '0.1em' }}>
          {(item.messages ?? 0).toLocaleString()} M
        </div>
      </div>
    </div>
  )
}

/** 年度报告：1:1 对齐 weflow-x 的 11 幕黑金沉浸式交互。 */
export function AnnualReportView({ accountId, accountEpoch, period, years, counts, onPeriodChange, onClose }: {
  accountId: string
  accountEpoch: number
  period: ReportPeriod
  years: readonly number[]
  counts: YearCounts
  onPeriodChange(period: ReportPeriod): void
  onClose(): void
}) {
  const run = useReportRun({ accountId, accountEpoch, scope: 'annual', period })
  const report = run.phase === 'running' ? null : run.report
  const title = annualTitle(period)
  const options = useMemo(() => periodSelectOptions(years, period, counts), [years, period, counts])

  const dialogRef = useRef<HTMLDialogElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const p0CanvasRef = useRef<HTMLCanvasElement | null>(null)
  const s3LayoutRef = useRef<HTMLDivElement | null>(null)
  const s3ListRef = useRef<HTMLDivElement | null>(null)

  const [currentScene, setCurrentScene] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)
  const [s3LineVars, setS3LineVars] = useState<CSSProperties>({})
  const [buttonText, setButtonText] = useState('EXTRACT RECORD')
  const [isExtracting, setIsExtracting] = useState(false)
  const [exportStatus, setExportStatus] = useState<string | null>(null)

  const nightPerson = usePerson(accountId, report?.nightCompanion?.conversationId, report?.nightCompanion?.displayName ?? '')
  const mutualPerson = usePerson(accountId, report?.balancedFriend?.conversationId, report?.balancedFriend?.displayName ?? '')
  const initiatedPerson = usePerson(accountId, report?.initiative.topInitiated?.conversationId, report?.initiative.topInitiated?.displayName ?? '')
  const fastestPerson = usePerson(accountId, report?.response.fastestFriend?.conversationId, report?.response.fastestFriend?.displayName ?? '')
  const streakPerson = usePerson(accountId, report?.streak?.conversationId, report?.streak?.displayName ?? '')
  const busiestTopPerson = usePerson(accountId, report?.busiestDay?.topFriend?.conversationId, report?.busiestDay?.topFriend?.displayName ?? '')
  const fadingPerson = usePerson(accountId, report?.fadingFriend?.conversationId, report?.fadingFriend?.displayName ?? '')

  useLayoutEffect(() => {
    const el = dialogRef.current
    el?.showModal()
    return () => { if (el?.open) el.close() }
  }, [])

  useLayoutEffect(() => {
    setCurrentScene(0)
  }, [period])

  const closingRef = useRef(false)
  const close = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    onClose()
  }, [onClose])

  const goToScene = useCallback((index: number) => {
    if (isAnimating || index === currentScene || index < 0 || index >= TOTAL_SCENES) return
    setIsAnimating(true)
    setCurrentScene(index)
    setTimeout(() => {
      setIsAnimating(false)
    }, 1500)
  }, [currentScene, isAnimating])

  // Wheel & touch navigation
  useEffect(() => {
    if (!report || isExtracting) return

    let touchStartY = 0
    let lastWheelTime = 0

    const handleWheel = (e: WheelEvent) => {
      const now = Date.now()
      if (now - lastWheelTime < 1000) return
      if (Math.abs(e.deltaY) > 30) {
        lastWheelTime = now
        goToScene(e.deltaY > 0 ? currentScene + 1 : currentScene - 1)
      }
    }

    const handleTouchStart = (e: TouchEvent) => {
      touchStartY = e.touches[0].clientY
    }

    const handleTouchMove = (e: TouchEvent) => {
      e.preventDefault()
    }

    const handleTouchEnd = (e: TouchEvent) => {
      const deltaY = touchStartY - e.changedTouches[0].clientY
      if (deltaY > 40) goToScene(currentScene + 1)
      else if (deltaY < -40) goToScene(currentScene - 1)
    }

    const target = containerRef.current
    if (!target) return
    target.addEventListener('wheel', handleWheel, { passive: false })
    target.addEventListener('touchstart', handleTouchStart, { passive: false })
    target.addEventListener('touchmove', handleTouchMove, { passive: false })
    target.addEventListener('touchend', handleTouchEnd)

    return () => {
      target.removeEventListener('wheel', handleWheel)
      target.removeEventListener('touchstart', handleTouchStart)
      target.removeEventListener('touchmove', handleTouchMove)
      target.removeEventListener('touchend', handleTouchEnd)
    }
  }, [currentScene, report, isExtracting, goToScene])

  // S0 particle canvas
  useEffect(() => {
    if (!report || currentScene !== 0) return

    const canvas = p0CanvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    let rafId = 0
    let particles: Array<{ x: number; y: number; vx: number; vy: number; size: number; alpha: number }> = []

    const buildParticle = () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      vx: (Math.random() - 0.5) * 0.3,
      vy: (Math.random() - 0.5) * 0.3,
      size: Math.random() * 1.5 + 0.5,
      alpha: Math.random() * 0.5 + 0.1
    })

    const initParticles = () => {
      const count = Math.max(36, Math.floor((canvas.width * canvas.height) / 15000))
      particles = Array.from({ length: count }, () => buildParticle())
    }

    const resizeCanvas = () => {
      const parent = canvas.parentElement
      canvas.width = parent?.clientWidth || window.innerWidth
      canvas.height = parent?.clientHeight || window.innerHeight
      initParticles()
    }

    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        p.x += p.vx
        p.y += p.vy
        if (p.x < 0 || p.x > canvas.width) p.vx *= -1
        if (p.y < 0 || p.y > canvas.height) p.vy *= -1

        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        const particleAlpha = p.alpha * (i % 4 === 0 ? 0.95 : 0.72)
        ctx.fillStyle = i % 4 === 0
          ? `rgba(184, 148, 90, ${particleAlpha})`
          : `rgba(255, 255, 255, ${particleAlpha})`
        ctx.fill()

        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j]
          const dx = p.x - q.x
          const dy = p.y - q.y
          const distance = Math.sqrt(dx * dx + dy * dy)
          if (distance < 150) {
            const lineAlpha = (1 - distance / 150) * 0.15
            ctx.beginPath()
            ctx.moveTo(p.x, p.y)
            ctx.lineTo(q.x, q.y)
            ctx.strokeStyle = i % 3 === 0
              ? `rgba(184, 148, 90, ${lineAlpha * 0.8})`
              : `rgba(255, 255, 255, ${lineAlpha * 0.72})`
            ctx.lineWidth = 0.5
            ctx.stroke()
          }
        }
      }
      rafId = requestAnimationFrame(animate)
    }

    resizeCanvas()
    window.addEventListener('resize', resizeCanvas)
    animate()

    return () => {
      window.removeEventListener('resize', resizeCanvas)
      cancelAnimationFrame(rafId)
    }
  }, [report, currentScene])

  // S3 vertical line measurement
  useEffect(() => {
    if (!report) return
    let rafId = 0

    const updateS3Line = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        const root = containerRef.current
        const layout = s3LayoutRef.current
        const list = s3ListRef.current
        if (!root || !layout || !list) return

        const rootRect = root.getBoundingClientRect()
        const layoutRect = layout.getBoundingClientRect()
        const listRect = list.getBoundingClientRect()
        if (listRect.height <= 0 || layoutRect.width <= 0) return

        const leftOffset = Math.max(8, Math.min(16, layoutRect.width * 0.018))
        const lineLeft = layoutRect.left - rootRect.left + leftOffset
        const lineCenterTop = listRect.top - rootRect.top + listRect.height / 2

        setS3LineVars({
          '--s3-line-left': `${lineLeft}px`,
          '--s3-line-top': `${lineCenterTop}px`,
          '--s3-line-height': `${listRect.height}px`
        } as CSSProperties)
      })
    }

    updateS3Line()
    window.addEventListener('resize', updateS3Line)
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => updateS3Line())
      : null
    if (resizeObserver) {
      if (s3LayoutRef.current) resizeObserver.observe(s3LayoutRef.current)
      if (s3ListRef.current) resizeObserver.observe(s3ListRef.current)
    }

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', updateS3Line)
      resizeObserver?.disconnect()
    }
  }, [report, currentScene])

  const exportSupported = typeof window.weflowLite.analysis?.reportExport?.capture === 'function'
    && typeof window.weflowLite.analysis?.reportExport?.save === 'function'
  const extractAbortRef = useRef<AbortController | null>(null)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    extractAbortRef.current?.abort()
    extractAbortRef.current = null
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }
    delete document.documentElement.dataset.reportExporting
  }, [])

  const handleExtract = async () => {
    const api = window.weflowLite.analysis?.reportExport
    const root = containerRef.current
    if (isExtracting || !report || !root || !api) return

    const controller = new AbortController()
    const { signal } = controller
    extractAbortRef.current = controller
    const previousScene = currentScene
    setIsExtracting(true)
    setExportStatus(null)
    setButtonText('EXTRACTING...')
    document.documentElement.dataset.reportExporting = 'true'

    const waitForVisible = async () => {
      if (!document.hidden || signal.aborted) return
      await new Promise<void>(resolve => {
        const finish = () => {
          document.removeEventListener('visibilitychange', onVisibilityChange)
          signal.removeEventListener('abort', finish)
          resolve()
        }
        const onVisibilityChange = () => {
          if (!document.hidden) finish()
        }
        document.addEventListener('visibilitychange', onVisibilityChange)
        signal.addEventListener('abort', finish, { once: true })
      })
    }

    const measureCaptureRect = (inset = 0) => {
      const vw = Math.max(1, Math.floor(window.innerWidth))
      const vh = Math.max(1, Math.floor(window.innerHeight))
      const rect = root.getBoundingClientRect()
      const x = Math.max(0, Math.min(vw - 1, Math.floor(rect.left)))
      const y = Math.max(0, Math.min(vh - 1, Math.floor(rect.top)))
      const maxWidth = Math.max(1, vw - x - inset)
      const maxHeight = Math.max(1, vh - y - inset)
      const width = Math.max(1, Math.min(maxWidth, Math.floor(rect.right) - x - inset))
      const height = Math.max(1, Math.min(maxHeight, Math.floor(rect.bottom) - y - inset))
      return { x, y, width, height }
    }

    const captureCurrentScene = async (): Promise<Uint8Array> => {
      const insets = [0, 2, 8]
      let lastError: unknown
      for (let attempt = 0; attempt < insets.length; attempt++) {
        if (signal.aborted) throw new Error('REPORT_EXPORT_ABORTED')
        await waitForVisible()
        if (signal.aborted) throw new Error('REPORT_EXPORT_ABORTED')
        if (attempt > 0) {
          await wait(140)
          await waitForNextPaint()
          await waitForVisible()
        }
        if (signal.aborted) throw new Error('REPORT_EXPORT_ABORTED')
        const rect = measureCaptureRect(insets[attempt])
        try {
          return await api.capture(rect)
        } catch (err) {
          lastError = err
          const msg = err instanceof Error ? err.message : ''
          if (!msg.includes('REPORT_CAPTURE_RECT_INVALID') && !msg.includes('REPORT_CAPTURE_FAILED')) {
            throw err
          }
        }
      }
      throw lastError
    }

    try {
      const files: ReportImageFile[] = []
      root.classList.add('exporting-scenes')
      await waitForNextPaint()
      await wait(120)

      for (let i = 0; i < TOTAL_SCENES; i++) {
        if (signal.aborted) return
        setCurrentScene(i)
        setButtonText(`EXTRACTING ${i + 1}/${TOTAL_SCENES}`)
        await waitForNextPaint()
        await wait(1700)
        if (signal.aborted) return

        const data = await captureCurrentScene()
        if (signal.aborted) return
        files.push({
          name: `P${String(i).padStart(2, '0')}_${SCENE_NAMES[i] || `SCENE_${i}`}.png`,
          data
        })
      }

      if (signal.aborted) return
      const saved = await api.save(annualFolderName(period), files)
      if (signal.aborted) return
      if (saved.saved) {
        setButtonText('SAVED TO DEVICE')
        setExportStatus(saved.directory ? `已导出到 ${saved.directory}` : '已保存全部页面图片')
      } else {
        setButtonText('EXTRACT RECORD')
        setExportStatus('已取消选择保存位置，图片未保存')
      }
    } catch (error) {
      if (signal.aborted) return
      const code = publicDiagnosticCode(error instanceof Error ? error.message : 'REPORT_EXPORT_FAILED')
      setButtonText('EXPORT FAILED')
      setExportStatus(`导出失败（${code}）`)
    } finally {
      if (extractAbortRef.current === controller) extractAbortRef.current = null
      delete document.documentElement.dataset.reportExporting
      root.classList.remove('exporting-scenes')
      if (!signal.aborted) {
        setCurrentScene(previousScene)
        await wait(80)
        if (!signal.aborted) {
          resetTimerRef.current = setTimeout(() => {
            resetTimerRef.current = null
            if (!signal.aborted) {
              setButtonText('EXTRACT RECORD')
              setIsExtracting(false)
            }
          }, 2200)
        }
      }
    }
  }

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    event.stopPropagation()
    if (!report || isExtracting) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
      event.preventDefault()
      goToScene(currentScene + 1)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault()
      goToScene(currentScene - 1)
    }
  }

  const getSceneClass = (index: number) => {
    if (index === currentScene) return 'scene active'
    if (index < currentScene) return 'scene prev'
    return 'scene next'
  }

  const renderTopControls = (showPeriodAndRerun: boolean) => (
    <div className="top-controls">
      {showPeriodAndRerun && (
        <>
          <Select
            variant="bare"
            className="top-period-select"
            label="切换年份"
            value={periodValue(period)}
            disabled={isExtracting}
            options={options}
            onChange={value => onPeriodChange(parsePeriod(value))}
          />
          <AnnualSettings className="top-pill" />
          {run.phase !== 'upgrade' && (
            <button
              type="button"
              className="top-pill"
              disabled={isExtracting || run.phase === 'running' || run.phase === 'loading'}
              onClick={run.rerun}
            >
              <RefreshCcw size={12} />
              <span>重新生成</span>
            </button>
          )}
        </>
      )}
      <button type="button" className="close-btn" aria-label="关闭" disabled={isExtracting} onClick={() => { if (!isExtracting) close() }}>
        <X size={16} />
      </button>
    </div>
  )

  let body: React.ReactNode
  if (run.phase === 'running' || run.phase === 'loading' || run.phase === 'preparing') {
    const pct = run.phase === 'running' && run.progress && run.progress.total !== null && run.progress.total > 0
      ? Math.min(100, Math.max(0, Math.round((run.progress.done / run.progress.total) * 100)))
      : 0
    const stageText = run.phase === 'loading'
      ? '正在读取已生成的年度报告...'
      : run.phase === 'preparing'
        ? '正在准备统计...'
        : run.progress && run.progress.total !== null && run.progress.total > 0
          ? `正在分析 ${run.progress.done} / ${run.progress.total} 个会话`
          : '正在生成年度报告...'
    body = (
      <div className="annual-report-window loading">
        {renderTopControls(false)}
        <div className="loading-ring">
          <svg viewBox="0 0 100 100">
            <circle className="ring-bg" cx="50" cy="50" r="42" />
            <circle
              className="ring-progress"
              cx="50"
              cy="50"
              r="42"
              style={{ strokeDashoffset: 264 - (264 * pct / 100) }}
            />
          </svg>
          <span className="ring-text">{pct}%</span>
        </div>
        <p className="loading-stage">{stageText}</p>
        <p className="loading-hint">进行中</p>
        {run.phase === 'running' && (
          <button type="button" className="top-pill" onClick={run.cancel}>取消</button>
        )}
      </div>
    )
  } else if (!report) {
    const errText = run.phase === 'upgrade'
      ? '当前组件版本不支持年度报告，请更新组件后再生成。'
      : run.phase === 'preferences-error'
        ? '读取排除名单失败，暂时无法生成年度报告。'
        : run.failure
          ? reportFailureMessage(run.failure, run.period)
          : '暂无数据'
    body = (
      <div className="annual-report-window error">
        {renderTopControls(true)}
        <p>{errText}</p>
        {run.phase === 'preferences-error' && (
          <button type="button" className="top-pill" onClick={run.retryPreferences}>重试</button>
        )}
        {run.phase === 'failed' && run.failure?.kind !== 'limit' && (
          <button type="button" className="top-pill" onClick={run.rerun}>重试</button>
        )}
      </div>
    )
  } else {
    const yearTitle = report.year !== null ? String(report.year) : '历史以来'
    const finalYearLabel = report.year === null ? 'ALL YEARS' : String(report.year)
    const compactYearTitle = yearTitle.replace(/\s+/g, '')
    const isNumericYearTitle = /^\d+$/.test(compactYearTitle)
    const yearTitleVariantClass = isNumericYearTitle
      ? 'title-year--numeric'
      : compactYearTitle.length >= 5
        ? 'title-year--text-long'
        : 'title-year--text'

    const topFriends = report.topFriends.slice(0, 3)
    const activeCompanions = report.monthlyCompanions.filter(m => m.messages !== null && m.messages > 0)
    const endingPostCount = report.moments?.status === 'ok' ? report.moments.posts : 0
    const endingReceivedChats = report.initiative.startsPeer
    const endingTopPhrase = report.phrases[0]?.text || ''
    const partialNotice = reportPartialFailure(report)

    const initiativePct = report.initiative.rateMine !== null ? Math.round(report.initiative.rateMine * 100) : null
    const fastestSec = report.response.fastestFriend
      ? Math.max(1, Math.round(report.response.fastestFriend.averageMs / 1000))
      : report.response.mine
        ? Math.max(1, Math.round(report.response.mine.fastestMs / 1000))
        : null

    body = (
      <div className="annual-report-window" data-scene={currentScene} style={s3LineVars} ref={containerRef}>
        {renderTopControls(true)}

        <div className="p0-bg-layer">
          <canvas ref={p0CanvasRef} className="p0-particle-canvas" />
          <div className="p0-center-glow" />
        </div>

        <div className="film-grain" />
        <div id="memory-core" />

        <div className="pagination">
          {Array.from({ length: TOTAL_SCENES }).map((_, i) => (
            <div
              key={i}
              className={`dot-nav ${currentScene === i ? 'active' : ''}`}
              onClick={() => goToScene(i)}
            />
          ))}
        </div>

        <div className="swipe-hint">向下滑动以继续</div>

        {/* S0: THE ARCHIVE */}
        <div className={getSceneClass(0)} id="scene-0">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">一切的起点</div>
          </div>
          <div className="reveal-wrap title-year-wrap">
            <div className={`reveal-inner serif title-year ${yearTitleVariantClass} delay-1`}>{yearTitle}</div>
          </div>
          <div className="reveal-wrap desc-text p0-desc">
            <div className="reveal-inner serif delay-2 p0-desc-inner">
              那些被岁月悄悄掩埋的对话<br />原来都在这里，等待一个春天。
            </div>
          </div>
        </div>

        {/* S1: VOLUME */}
        <div className={getSceneClass(1)} id="scene-1">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">消息报告</div>
          </div>
          <div className="reveal-wrap">
            <div className="reveal-inner title-data delay-1 num-display">
              <DecodeText value={report.overview.totalMessages.toLocaleString()} active={currentScene === 1} />
            </div>
          </div>
          <div className="reveal-wrap desc-text">
            <div className="reveal-inner serif delay-2">
              {report.year !== null ? '这一年' : '这些年'}，你说出了{' '}
              <strong className="num-display" style={{ color: COLOR.accentGold }}>
                {report.overview.totalMessages.toLocaleString()}
              </strong>{' '}
              句话。<br />
              无数个日夜的碎碎念，都是为了在茫茫人海中，刻下彼此来过的痕迹。
            </div>
          </div>
        </div>

        {/* S2: NOCTURNE */}
        <div className={getSceneClass(2)} id="scene-2">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">深夜</div>
          </div>
          <div className="reveal-wrap">
            <div className="reveal-inner serif title-time delay-1">
              {report.nightCompanion ? nightPerson.name : '00:00'}
            </div>
          </div>
          <div className="reveal-wrap">
            <br />
            <div className="reveal-inner serif scene0-cn-tag delay-1" style={{ fontSize: '1rem', color: 'var(--c-text-muted)', margin: '1vh 0' }}>
              在深夜陪你聊天最多的人
            </div>
          </div>
          <div className="reveal-wrap desc-text">
            <div className="reveal-inner serif delay-2">
              梦境之外，你与{report.nightCompanion ? nightPerson.name : '00:00'}共同醒着度过了许多个夜晚<br />
              “曾有
              <strong className="num-display" style={{ color: COLOR.accentGold, margin: '0 10px', fontSize: '1.5rem' }}>
                <DecodeText value={(report.nightCompanion?.nightMessages || 0).toLocaleString()} active={currentScene === 2} />
              </strong>
              条消息在那些无人知晓的夜里，代替星光照亮了彼此”
            </div>
          </div>
        </div>

        {/* S3: GRAVITY CENTERS */}
        <div className={getSceneClass(3)} id="scene-3">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">聊天排行</div>
          </div>

          <div className="s3-layout" ref={s3LayoutRef}>
            <div className="reveal-wrap s3-subtitle-wrap">
              <div className="reveal-inner serif delay-1 s3-subtitle">漫长的岁月里，是他们，让你的时间有了实实在在的重量。</div>
            </div>

            <div className="contact-list" ref={s3ListRef}>
              {topFriends.map((f, i) => (
                <div className="reveal-wrap s3-row-wrap" key={f.conversationId}>
                  <div className={`reveal-inner c-item delay-${i + 1}`}>
                    <div className="c-info">
                      <div className="serif c-name" style={{ color: i === 0 ? COLOR.accentGold : i === 1 ? COLOR.textStrong : COLOR.textMuted }}>
                        <FriendLabel accountId={accountId} conversationId={f.conversationId} reportedName={f.displayName} />
                      </div>
                      <div className="mono c-sub num-display">TOP {i + 1}</div>
                    </div>
                    <div className="c-count num-display" style={{ color: i === 0 ? COLOR.accentGold : COLOR.textSoft }}>
                      {f.messages.toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
              {topFriends.length === 0 && (
                <div className="reveal-wrap s3-row-wrap">
                  <div className="reveal-inner c-item delay-1">
                    <div className="c-info">
                      <div className="serif c-name" style={{ color: COLOR.textSoft }}>暂无记录</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* S4: TIME WAVEFORM */}
        <div className={getSceneClass(4)} id="scene-4">
          <div className="reveal-wrap en-tag" style={{ zIndex: 10 }}>
            <div className="reveal-inner serif scene0-cn-tag">时间的长河</div>
          </div>
          <div className="reveal-wrap desc-text" style={{ position: 'absolute', top: '15vh', left: '50vw', transform: 'translateX(-50%)', textAlign: 'center', zIndex: 10, marginTop: 0, width: '100%' }}>
            <div className="reveal-inner serif delay-1" style={{ color: COLOR.textMuted, fontSize: '1.2rem', letterSpacing: '0.1em' }}>
              十二个月的更迭，就像走过了一万个冬天<br />时间在变，但好在总有人陪在身边。
            </div>
          </div>

          {activeCompanions.length > 0 ? (
            <div style={{ position: 'absolute', top: '55%', left: '10vw', width: '80vw', height: '1px', background: 'transparent' }}>
              {activeCompanions.map((m, i) => (
                <WaveformCompanionNode key={m.period} accountId={accountId} item={m} index={i} total={activeCompanions.length} />
              ))}
            </div>
          ) : (
            <div className="reveal-wrap desc-text" style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', marginTop: 0 }}>
              <div className="reveal-inner serif delay-1" style={{ color: COLOR.textSoft }}>暂无记忆声纹</div>
            </div>
          )}
        </div>

        {/* S5: MUTUAL RESONANCE */}
        <div className={getSceneClass(5)} id="scene-5">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">回应的艺术</div>
          </div>
          {report.balancedFriend ? (
            <>
              <div className="reveal-wrap desc-text" style={{ position: 'absolute', top: '20vh', marginTop: 0 }}>
                <div className="reveal-inner serif delay-1" style={{ fontSize: 'clamp(3rem, 7vw, 4rem)', color: COLOR.accentGold, letterSpacing: '0.05em' }}>
                  {mutualPerson.name}
                </div>
              </div>

              <div className="reveal-wrap" style={{ position: 'absolute', top: '42vh', left: '15vw' }}>
                <div className="reveal-inner serif scene0-cn-tag delay-2" style={{ fontSize: '0.8rem', color: COLOR.textMuted, letterSpacing: '0.2em' }}>发出</div>
                <div className="reveal-inner num-display delay-2" style={{ fontSize: 'clamp(2rem, 5vw, 3.5rem)', color: COLOR.accentGold, marginTop: '10px' }}>
                  <DecodeText value={report.balancedFriend.sent.toLocaleString()} active={currentScene === 5} />
                </div>
              </div>
              <div className="reveal-wrap" style={{ position: 'absolute', top: '42vh', right: '15vw', textAlign: 'right' }}>
                <div className="reveal-inner serif scene0-cn-tag delay-2" style={{ fontSize: '0.8rem', color: COLOR.textMuted, letterSpacing: '0.2em' }}>收到</div>
                <div className="reveal-inner num-display delay-2" style={{ fontSize: 'clamp(2rem, 5vw, 3.5rem)', color: COLOR.accentGold, marginTop: '10px' }}>
                  <DecodeText value={report.balancedFriend.received.toLocaleString()} active={currentScene === 5} />
                </div>
              </div>

              <div className="reveal-wrap desc-text" style={{ position: 'absolute', bottom: '20vh', marginTop: 0 }}>
                <div className="reveal-inner serif delay-3">
                  你们之间收发的消息高达{' '}
                  <strong className="num-display" style={{ color: COLOR.accentGold, fontSize: '1.5rem' }}>
                    {Math.round(report.balancedFriend.balance * 100)}%
                  </strong>{' '}
                  的平衡率
                  <br />
                  <span style={{ fontSize: '1rem', color: COLOR.textMuted, marginTop: '15px', display: 'block' }}>
                    “你抛出的每一句话，都落在了对方的心里。<br />所谓重逢，就是我走向你的时候，你也在走向我。”
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="reveal-wrap desc-text" style={{ marginTop: '25vh' }}>
              <div className="reveal-inner serif delay-1">
                今年似乎独自咽下了很多话。<br />请相信，分别和孤独总会迎来终结，你终会遇到那个懂你的TA。
              </div>
            </div>
          )}
        </div>

        {/* S6: SOCIAL KINETICS */}
        <div className={getSceneClass(6)} id="scene-6">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">我的风格</div>
          </div>
          {initiativePct !== null || fastestSec !== null ? (
            <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}>
              {initiativePct !== null && (
                <div className="reveal-wrap" style={{ position: 'absolute', top: '28vh', left: '15vw', width: '38vw', textAlign: 'left' }}>
                  <div className="reveal-inner serif scene0-cn-tag delay-1" style={{ fontSize: '0.8rem', color: COLOR.textMuted, letterSpacing: '0.2em' }}>我的主动性</div>
                  <div className="reveal-inner num-display delay-2" style={{ fontSize: 'clamp(4.5rem, 8vw, 7rem)', color: COLOR.accentGold, lineHeight: '1', margin: '2vh 0' }}>
                    {initiativePct}%
                  </div>
                  <div className="reveal-inner serif delay-3" style={{ fontSize: '1.2rem', color: COLOR.textSoft, lineHeight: '1.8' }}>
                    <div style={{ fontSize: '1.3rem', color: COLOR.textStrong, marginBottom: '0.6vh' }}>
                      {initiativePct >= 50 ? '你的聊天开场大多由你发起。' : '多数时候是好友先向你开口。'}
                    </div>
                    {report.initiative.topInitiated && report.initiative.topInitiated.startsMine > 0 ? (
                      <div style={{ marginBottom: '0.6vh' }}>
                        其中<strong style={{ color: COLOR.accentGold }}>{initiatedPerson.name}</strong>是你最常联系的人，
                        有<strong className="num-display" style={{ color: COLOR.accentGold, fontSize: '1.2rem', margin: '0 4px' }}>{report.initiative.topInitiated.startsMine.toLocaleString()}</strong>次，是你先忍不住敲响了对方的门
                      </div>
                    ) : (
                      <div style={{ marginBottom: '0.6vh' }}>
                        你主动发起了<strong className="num-display" style={{ color: COLOR.accentGold, fontSize: '1.2rem', margin: '0 4px' }}>{report.initiative.startsMine.toLocaleString()}</strong>次联络。
                      </div>
                    )}
                    <span style={{ fontSize: '0.9rem', color: COLOR.textMuted }}>想见一个人的心，总是走在时间的前面。</span>
                  </div>
                </div>
              )}
              {fastestSec !== null && (
                <div className="reveal-wrap" style={{ position: 'absolute', bottom: '22vh', right: '15vw', width: '38vw', textAlign: 'right' }}>
                  <div className="reveal-inner serif scene0-cn-tag delay-4" style={{ fontSize: '0.8rem', color: COLOR.textMuted, letterSpacing: '0.3em' }}>回应速度</div>
                  <div className="reveal-inner num-display delay-5" style={{ fontSize: 'clamp(3.5rem, 6vw, 5rem)', color: COLOR.accentSoft, lineHeight: '1', margin: '2vh 0' }}>
                    <DecodeText value={fastestSec} active={currentScene === 6} />S
                  </div>
                  <div className="reveal-inner serif delay-6" style={{ fontSize: '1.2rem', color: COLOR.textSoft, lineHeight: '1.8' }}>
                    {report.response.fastestFriend ? (
                      <>
                        你回复 <strong style={{ color: COLOR.accentGold }}>{fastestPerson.name}</strong> 的消息总是很快。<br />
                      </>
                    ) : (
                      <>每一次及时的回应，都在把距离悄悄拉近。<br /></>
                    )}
                    <span style={{ fontSize: '0.9rem', color: COLOR.textMuted }}>这世上最让人安心的默契，莫过于一句 &quot;我在&quot;。</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="reveal-wrap desc-text" style={{ marginTop: '25vh' }}>
              <div className="reveal-inner serif delay-1">暂无数据。</div>
            </div>
          )}
        </div>

        {/* S7: THE SPARK */}
        <div className={getSceneClass(7)} id="scene-7">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">聊天火花</div>
          </div>

          {report.streak && (
            <div className="reveal-wrap" style={{ position: 'absolute', top: '35vh', left: '15vw', textAlign: 'left' }}>
              <div className="reveal-inner serif scene0-cn-tag delay-1" style={{ fontSize: '0.8rem', color: COLOR.textMuted, letterSpacing: '0.3em', marginBottom: '2vh' }}>最长连续聊天</div>
              <div className="reveal-inner serif delay-2" style={{ fontSize: 'clamp(3rem, 6vw, 5rem)', color: COLOR.accentGold, letterSpacing: '0.02em' }}>
                {streakPerson.name}
              </div>
              <div className="reveal-inner serif delay-3" style={{ fontSize: '1.2rem', color: COLOR.textSoft, marginTop: '2vh' }}>
                你们曾连续 <strong className="num-display" style={{ color: COLOR.accentGold, fontSize: '1.8rem' }}><DecodeText value={report.streak.days} active={currentScene === 7} /></strong> 天，聊到忘记了时间,<br />
                那些舍不得说再见的日夜，连成了最漫长的春天。
              </div>
            </div>
          )}

          {report.busiestDay && (
            <div className="reveal-wrap" style={{ position: 'absolute', bottom: '28vh', right: '15vw', maxWidth: '42vw', textAlign: 'right' }}>
              <div className="reveal-inner serif scene0-cn-tag delay-4" style={{ fontSize: '0.8rem', color: COLOR.textMuted, letterSpacing: '0.3em', marginBottom: '2vh' }}>最热烈的一天</div>
              <div className="reveal-inner num-display delay-5" style={{ fontSize: 'clamp(2.5rem, 5vw, 4rem)', color: COLOR.accentGold, letterSpacing: '0.02em' }}>
                {report.busiestDay.date}
              </div>
              <div className="reveal-inner serif delay-6" style={{ fontSize: '1.2rem', color: COLOR.textSoft, marginTop: '2vh', lineHeight: 1.8 }}>
                这一天是你私聊最多的一天，共 <strong className="num-display" style={{ color: COLOR.accentGold, fontSize: '1.6rem' }}>{report.busiestDay.messages.toLocaleString()}</strong> 条消息。<br />
                {report.busiestDay.topFriend
                  ? <>这一天聊得最多的是 <strong style={{ color: COLOR.accentGold }}>{busiestTopPerson.name}</strong>，<strong className="num-display" style={{ color: COLOR.accentGold, fontSize: '1.35rem' }}>{report.busiestDay.topFriend.messages.toLocaleString()}</strong> 条。</>
                  : null}
              </div>
            </div>
          )}

          {!report.streak && !report.busiestDay && (
            <div className="reveal-wrap desc-text" style={{ marginTop: '25vh' }}>
              <div className="reveal-inner serif delay-1">没有激起过火花。</div>
            </div>
          )}
        </div>

        {/* S8: FADING SIGNALS */}
        <div className={getSceneClass(8)} id="scene-8">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">曾经的好友</div>
          </div>

          {report.fadingFriend && fadingPerson.avatarUri && (
            <div className="s8-bg-layer">
              <img src={fadingPerson.avatarUri} alt="" className="bg-avatar" />
            </div>
          )}

          {report.fadingFriend ? (
            <div className="s8-floating-layout">
              <div className="s8-hero-unit">
                <div className="reveal-wrap">
                  <div
                    className={`reveal-inner s8-name delay-1${
                      fadingPerson.name.length >= 7
                        ? ' s8-name--long'
                        : fadingPerson.name.length >= 4
                          ? ' s8-name--medium'
                          : ''
                    }`}
                  >
                    {fadingPerson.name}
                  </div>
                </div>
                <div className="reveal-wrap">
                  <div className="reveal-inner s8-meta delay-2">
                    {report.fadingFriend.earlyStart} ~ {report.fadingFriend.earlyEnd} /
                    <span className="num-display" style={{ margin: '0 10px', fontSize: '1.4em' }}>
                      <DecodeText value={report.fadingFriend.lateMessages.toLocaleString()} active={currentScene === 8} />
                    </span>
                    MESSAGES
                  </div>
                </div>
              </div>

              <div className="s8-fragments">
                <div className="reveal-wrap fragment f1">
                  <div className="reveal-inner delay-3">
                    “我一直相信我们能够再次相见，<br />相信分别的日子总会迎来终结。”
                  </div>
                </div>
                <div className="reveal-wrap fragment f2">
                  <div className="reveal-inner delay-4">
                    所有的离散，或许都只是一场漫长的越冬。<br />
                    飞鸟要越过一万座雪山，才能带来春天的第一行回信；<br />
                    树木要褪去一万次枯叶，才能记住风的形状。
                  </div>
                </div>
                <div className="reveal-wrap fragment f3">
                  <div className="reveal-inner delay-5">
                    哪怕要熬过几千个无法见面的黄昏，也要相信，<br />
                    总有一次日出的晨光，是为了照亮我们重逢的归途。
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="s8-floating-layout">
              <div className="reveal-wrap s8-empty-wrap">
                <div className="reveal-inner serif s8-empty-text delay-1">
                  缘分温柔地眷顾着你。<br />
                  这一年，所有重要的人都在，没有一次无疾而终的告别。
                </div>
              </div>
            </div>
          )}
        </div>

        {/* S9: LEXICON & ARCHIVE */}
        <div className={getSceneClass(9)} id="scene-9">
          <div className="reveal-wrap en-tag">
            <div className="reveal-inner serif scene0-cn-tag">我的词云</div>
          </div>

          {report.phrases.slice(0, 12).map((phrase, i) => {
            const st = WORD_CLOUD_STYLES[i]
            return (
              <div
                key={phrase.text + i}
                className="word-burst"
                style={{
                  left: st.left,
                  top: st.top,
                  fontSize: st.fontSize,
                  color: st.color,
                  transitionDelay: st.delay,
                  '--target-op': st.targetOp
                } as CSSProperties}
              >
                <span className="float-el" style={{ animationDelay: st.floatDelay }}>{phrase.text}</span>
              </div>
            )
          })}
          {report.phrases.length === 0 && (
            <div className="reveal-wrap desc-text" style={{ marginTop: '25vh' }}>
              <div className="reveal-inner serif delay-1">词汇量太少，无法形成星云。</div>
            </div>
          )}
        </div>

        {/* S10: EXTRACTION */}
        <div className={getSceneClass(10)} id="scene-10" style={{ color: COLOR.paperInk }}>
          <div className="reveal-wrap en-tag" style={{ zIndex: 20 }}>
            <div className="reveal-inner serif scene0-cn-tag" style={{ color: COLOR.paperMuted }}>旅程的终点</div>
          </div>

          <div className="s10-shell">
            <div className="reveal-wrap" style={{ width: '100%' }}>
              <div className="reveal-inner delay-1" style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(12px, 2vh, 22px)' }}>
                <div className="mono num-display" style={{ fontSize: 'clamp(2.8rem, 5.5vw, 4.8rem)', color: COLOR.paperInk, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1 }}>
                  {finalYearLabel}
                </div>
                <div className="mono" style={{ fontSize: '0.8rem', color: COLOR.paperMuted, letterSpacing: '0.4em' }}>
                  TRANSMISSION COMPLETE
                </div>

                <div className="s10-stats">
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div className="serif scene0-cn-tag" style={{ fontSize: '0.75rem', color: COLOR.paperMuted, letterSpacing: '0.1em', marginBottom: '1vh' }}>朋友圈发帖</div>
                    <div className="num-display" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.5rem)', color: COLOR.accentMuted, fontWeight: 600 }}>
                      {report.moments?.status === 'ok' ? endingPostCount.toLocaleString() : '—'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div className="serif scene0-cn-tag" style={{ fontSize: '0.75rem', color: COLOR.paperMuted, letterSpacing: '0.1em', marginBottom: '1vh' }}>被动开场</div>
                    <div className="num-display" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.5rem)', color: COLOR.accentMuted, fontWeight: 600 }}>
                      {endingReceivedChats.toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div className="serif scene0-cn-tag" style={{ fontSize: '0.75rem', color: COLOR.paperMuted, letterSpacing: '0.1em', marginBottom: '1vh' }}>你最爱说</div>
                    <div className="num-display" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.5rem)', color: COLOR.accentMuted, fontWeight: 600 }}>
                      {endingTopPhrase ? `“${endingTopPhrase}”` : '—'}
                    </div>
                  </div>
                </div>

                <div className="serif" style={{ fontSize: 'clamp(1rem, 1.3vw, 1.2rem)', color: 'rgba(34, 28, 16, 0.82)', letterSpacing: '0.05em', lineHeight: 1.75 }}>
                  “故事的最后，我们把这一切悄悄还给岁月<br />只要这些文字还在，所有的离别，就都只是一场短暂的缺席。”
                </div>
                {partialNotice && (
                  <div className="serif" style={{ fontSize: '0.85rem', color: COLOR.paperMuted }}>
                    {partialNotice}
                  </div>
                )}
              </div>
            </div>

            <div className="btn-wrap">
              <div className="serif reveal-wrap">
                <div
                  className="reveal-inner delay-2"
                  style={{
                    fontSize: 'clamp(0.85rem, 1.05vw, 0.98rem)',
                    color: COLOR.paperMuted,
                    lineHeight: 1.85,
                    letterSpacing: '0.03em',
                    maxWidth: 'min(820px, 72vw)',
                    textAlign: 'center',
                    fontWeight: 500
                  }}
                >
                  数据数得清一万句落笔的寒暄，却度量不出一个默契的眼神。<br />
                  在这片由数字构建的大海里，热烈的回应未必是感情的全部轮廓。<br />
                  真正的爱与羁绊，从来都不在跳动的屏幕里，而在无法被量化的现实。
                </div>
              </div>
              {exportSupported && (
                <div className="reveal-wrap" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                  <button
                    type="button"
                    className="btn num-display reveal-inner delay-3"
                    onClick={handleExtract}
                    disabled={isExtracting}
                    style={{
                      background: isExtracting ? '#CDC4B0' : (buttonText === 'SAVED TO DEVICE' ? '#1A140A' : '#101010'),
                      color: 'var(--c-gold-strong)',
                      fontSize: '0.85rem',
                      border: '1px solid rgba(var(--c-gold-rgb), 0.45)',
                      minWidth: '200px'
                    }}
                  >
                    {buttonText}
                  </button>
                  {exportStatus && (
                    <div className="serif" style={{ fontSize: '0.85rem', color: COLOR.paperMuted }}>
                      {exportStatus}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return createPortal(
    <MotionDialog
      ref={dialogRef}
      className="annual-window-dialog"
      aria-label={title}
      onCancel={(event: SyntheticEvent<HTMLDialogElement>) => {
        event.preventDefault()
        if (!isExtracting) close()
      }}
      onClose={(event: SyntheticEvent<HTMLDialogElement>) => {
        if (event.currentTarget.open) return
        if (isExtracting) event.currentTarget.showModal()
        else close()
      }}
      onKeyDown={onDialogKeyDown}
    >
      {body}
    </MotionDialog>,
    document.body
  )
}
