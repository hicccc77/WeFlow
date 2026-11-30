import type { KeyboardEvent } from 'react'
import { useRovingTabStop } from '../../../components/ui/use-roving'
import type { ChapterMeta } from './Chapter'

/** ↑/↓ step between the dots and stop at the ends; Home/End jump to the first/last. */
const MOVES: Record<string, (index: number, last: number) => number> = {
  ArrowUp: index => Math.max(0, index - 1),
  ArrowDown: (index, last) => Math.min(last, index + 1),
  Home: () => 0,
  End: (_, last) => last
}

/**
 * The chapters as dots down the right edge of the report, where the 目录 column used to be:
 * the current chapter's dot stretches into a bar, and hovering the dots (or arrowing through
 * them) names every chapter beside its dot. A click scrolls there. One Tab stop that rests
 * on the current chapter; disabled while 导出图片 captures.
 */
export function ChapterDots({ chapters, active, disabled = false, onSelect }: { chapters: readonly ChapterMeta[]; active: string; disabled?: boolean; onSelect(id: string): void }) {
  const current = Math.max(0, chapters.findIndex(chapter => chapter.id === active))
  const { tabStop, focusProps } = useRovingTabStop(current, chapters.length)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const move = MOVES[event.key]
    if (!move || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const dots = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)')]
    const index = dots.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    event.preventDefault()
    dots[move(index, dots.length - 1)].focus()
  }
  return <nav className="report-dots" aria-label="章节">
    <div className="report-dots-track" onKeyDown={onKeyDown} {...focusProps}>
      {chapters.map((chapter, index) => <button key={chapter.id} type="button" className="report-dot" tabIndex={index === tabStop ? 0 : -1}
        aria-current={chapter.id === active ? 'location' : undefined} disabled={disabled} onClick={() => onSelect(chapter.id)}>
        <span className="report-dot-label">
          <span className="report-dot-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          {chapter.title}
        </span>
        <span className="report-dot-mark" aria-hidden="true" />
      </button>)}
    </div>
  </nav>
}
