import type { ComponentType } from 'react'
import { AnnualSettings } from '../home/AnnualSettings'
import { usePerson } from '../hooks/use-person'
import { useReportRun } from '../hooks/use-report-run'
import { dualFolderName, dualHeading, dualTitle, NO_YEAR_COUNTS, type ReportPeriod } from '../report-period'
import { ReportRunStatus } from '../report-shell/ReportRunStatus'
import { ReportShell } from '../report-shell/ReportShell'
import { dualProgressCopy } from '../report-shell/run-copy'
import type { DualChapterProps } from './chapters/chapter-props'
import { CoverChapter } from './chapters/CoverChapter'
import { DualClosingChapter } from './chapters/DualClosingChapter'
import { DualInitiativeChapter } from './chapters/DualInitiativeChapter'
import { DualPhrasesChapter } from './chapters/DualPhrasesChapter'
import { DualResponseChapter } from './chapters/DualResponseChapter'
import { DualRhythmChapter } from './chapters/DualRhythmChapter'
import { DualStreakChapter } from './chapters/DualStreakChapter'
import { FirstChatChapter } from './chapters/FirstChatChapter'
import { TotalsChapter } from './chapters/TotalsChapter'
import { DUAL_CHAPTERS, type DualChapterId } from './dual-chapters'
import './dual-report.css'

const CHAPTER_VIEWS: Record<DualChapterId, ComponentType<DualChapterProps>> = {
  'cover': CoverChapter,
  'first-chat': FirstChatChapter,
  'totals': TotalsChapter,
  'rhythm': DualRhythmChapter,
  'initiative': DualInitiativeChapter,
  'response': DualResponseChapter,
  'streak': DualStreakChapter,
  'phrases': DualPhrasesChapter,
  'closing': DualClosingChapter
}

/** With no message in the period, only the cover, the very first chat and 尾声 still say something true. */
const EMPTY_CHAPTERS: readonly DualChapterId[] = ['cover', 'first-chat', 'closing']

/**
 * 双人报告 with one friend for one period: runs (or reuses) the 'dual' aggregate, then the chapters.
 * The year switcher lists years without counts: the per-year counts cover every private chat,
 * and beside one friend's name they would read as messages with that friend.
 */
export function DualReportView({ accountId, accountEpoch, conversationId, displayName, period, years, onPeriodChange, onClose }: {
  accountId: string
  accountEpoch: number
  conversationId: string
  displayName: string
  period: ReportPeriod
  years: readonly number[]
  onPeriodChange(period: ReportPeriod): void
  onClose(): void
}) {
  const run = useReportRun({ accountId, accountEpoch, scope: 'dual', period, conversationId })
  const report = run.phase === 'running' ? null : run.report
  const { name } = usePerson(accountId, conversationId, displayName || report?.displayName || '')
  const chapters = report
    ? DUAL_CHAPTERS.filter(chapter => report.totals.messages > 0 || EMPTY_CHAPTERS.includes(chapter.id))
    : []
  const title = dualTitle(name, period)
  return <ReportShell kind="dual" heading={dualHeading(name)} title={title} period={period} years={years} counts={NO_YEAR_COUNTS} onPeriodChange={onPeriodChange} onClose={onClose}
    onRegenerate={run.phase === 'upgrade' ? undefined : run.rerun} regenerating={run.phase === 'running' || run.phase === 'loading'}
    generatedAt={run.phase === 'ready' ? run.generatedAt : null}
    chapters={chapters} folderName={dualFolderName(name, period)} actions={<AnnualSettings />} status={<ReportRunStatus run={run} title={title} progressCopy={dualProgressCopy} />}>
    {report && chapters.map((chapter, index) => {
      const View = CHAPTER_VIEWS[chapter.id]
      return <View key={chapter.id} accountId={accountId} report={report} index={index} name={name} />
    })}
  </ReportShell>
}
