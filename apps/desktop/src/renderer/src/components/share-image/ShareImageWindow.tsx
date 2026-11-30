import { MotionParagraph, Presence } from '../ui/motion'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Copy, Download, LoaderCircle, Sparkles } from 'lucide-react'
import { detailFailureCode } from '../../detail-workflow'
import { PortalWindow } from '../window/PortalWindow'
import { captureShareImage, stitchShareImage } from './share-capture'
import { SHARE_THEMES, shareThemeStyle } from './share-model'
import './share-image.css'

type Busy = 'copy' | 'save' | null

const FAILURES: Record<string, string> = {
  SHARE_IMAGE_TOO_TALL: '图片太长了，请减少内容后再试。',
  SHARE_IMAGE_CAPTURE_FAILED: '图片截取失败，请保持窗口在前台后重试。',
  REPORT_EXPORT_BUSY: '另一张图片正在保存，请稍后再试。'
}

/** The card's header: a mark, an optional title and one line under it. */
export type ShareImageHeading = { icon: ReactNode; title?: string; subtitle: string }

/** One option in the controls column, e.g. 隐藏昵称. */
export function ShareToggle({ checked, disabled, onChange, children }: { checked: boolean; disabled: boolean; onChange(checked: boolean): void; children: ReactNode }) {
  return <label className="share-toggle"><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />{children}</label>
}

/**
 * A share image in a window of its own (聊天海报, AI 总结, AI 回复): the theme and
 * the image's own options on the left, the picture on the right, then 复制图片 or
 * 保存图片. The picture is captured from that window on screen, so it looks exactly
 * as shown; the caller only supplies the card's header and content.
 */
export function ShareImageWindow({ windowTitle, meta, fileName, heading, footer, options, onClose, children }: {
  windowTitle: string
  meta?: ReactNode
  fileName: string
  heading: ShareImageHeading
  /** The footer's right-hand line, e.g. "聊天海报 · 本机生成". */
  footer: string
  /** The image's own options; `locked` while a copy or save runs. */
  options?(locked: boolean): ReactNode
  onClose(): void
  children: ReactNode
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const [theme, setTheme] = useState(SHARE_THEMES[0]!.id)
  const [busy, setBusy] = useState<Busy>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const exportApi = window.weflowLite.analysis?.reportExport
  const canSave = typeof exportApi?.capture === 'function' && typeof exportApi.saveOne === 'function'

  // The window the image is drawn in, by its frame name, as its title bar names it.
  const target = () => scroller.current?.ownerDocument.defaultView?.name || undefined
  const render = async (): Promise<Blob> => {
    if (!exportApi || !scroller.current || !image.current) throw new Error('SHARE_IMAGE_CAPTURE_FAILED')
    const view = target()
    return stitchShareImage(await captureShareImage(scroller.current, image.current, rect => exportApi.capture(rect, view)))
  }
  const run = async (kind: Exclude<Busy, null>) => {
    if (busy) return
    setBusy(kind); setNotice(null)
    try {
      const blob = await render()
      if (kind === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        if (mounted.current) setNotice({ tone: 'ok', text: '图片已复制，可以直接粘贴发送。' })
      } else {
        const result = await exportApi!.saveOne!({ name: fileName, data: new Uint8Array(await blob.arrayBuffer()) }, target())
        if (mounted.current) setNotice(result.saved ? { tone: 'ok', text: `图片已保存${result.fileName ? `：${result.fileName}` : ''}` } : { tone: 'ok', text: '没有选择保存位置，图片未保存。' })
      }
    } catch (error) {
      const code = detailFailureCode(error, 'SHARE_IMAGE_CAPTURE_FAILED')
      if (mounted.current) setNotice({ tone: 'error', text: FAILURES[code] ?? (kind === 'copy' ? '复制失败，可以改用保存图片。' : '保存失败，请稍后重试。') })
    } finally { if (mounted.current) setBusy(null) }
  }

  const locked = Boolean(busy)
  return <PortalWindow title={windowTitle} meta={meta} size={{ width: 1000, height: 800 }} locked={locked} surface="card" className="share-window" onClose={onClose}>
    <div className="share-window-body">
      <aside className="share-controls" aria-label="图片样式">
        <fieldset>
          <legend>风格</legend>
          <div className="share-themes">{SHARE_THEMES.map(item => <button key={item.id} type="button" className="share-theme-swatch" style={shareThemeStyle(item.id) as CSSProperties}
            aria-pressed={theme === item.id} disabled={locked} onClick={() => setTheme(item.id)}><span aria-hidden="true" />{item.label}</button>)}</div>
        </fieldset>
        {options?.(locked)}
        <div className="share-actions">
          <button type="button" className="is-primary" disabled={!canSave || locked} onClick={() => void run('save')}>
            {busy === 'save' ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}保存图片
          </button>
          <button type="button" disabled={!canSave || locked} onClick={() => void run('copy')}>
            {busy === 'copy' ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}复制图片
          </button>
        </div>
        <Presence>{!canSave && <MotionParagraph className="share-notice" data-tone="error">当前版本不支持导出图片。</MotionParagraph>}</Presence>
        <Presence>{notice && <MotionParagraph className="share-notice" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</MotionParagraph>}</Presence>
        <p className="share-hint">图片按屏幕上的样子截取，保存期间请不要切换窗口。</p>
      </aside>
      <div ref={scroller} className="share-preview">
        <div ref={image} className="share-image" style={shareThemeStyle(theme) as CSSProperties}>
          <div className="share-card">
            <header className="share-head">
              <span className="share-head-mark" aria-hidden="true">{heading.icon}</span>
              <div className="share-head-text">
                {heading.title && <strong>{heading.title}</strong>}
                <span>{heading.subtitle}</span>
              </div>
            </header>
            {children}
            <footer className="share-footer">
              <span className="share-brand"><Sparkles size={12} aria-hidden="true" />Alpha</span>
              <span>{footer}</span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  </PortalWindow>
}
