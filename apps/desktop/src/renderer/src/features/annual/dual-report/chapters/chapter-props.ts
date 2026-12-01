import type { WeFlowLiteDualReport } from '../../../../../../shared/aggregate-analysis'
import { DUAL_CHAPTERS, type DualChapterId } from '../dual-chapters'

/** `name` is the friend's resolved display name. */
export type DualChapterProps = { accountId: string; report: WeFlowLiteDualReport; index: number; name: string }

export const dualChapterTitle = (id: DualChapterId) => DUAL_CHAPTERS.find(chapter => chapter.id === id)?.title ?? id
