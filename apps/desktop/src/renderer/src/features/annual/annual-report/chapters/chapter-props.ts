import type { WeFlowLiteAnnualReportV2 } from '../../../../../../shared/aggregate-analysis'
import { ANNUAL_CHAPTERS, type AnnualChapterId } from '../annual-chapters'

export type AnnualChapterProps = { accountId: string; report: WeFlowLiteAnnualReportV2; index: number }

export const annualChapterTitle = (id: AnnualChapterId) => ANNUAL_CHAPTERS.find(chapter => chapter.id === id)?.title ?? id
