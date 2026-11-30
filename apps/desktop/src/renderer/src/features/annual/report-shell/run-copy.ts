import { AGGREGATE_LIMIT, type AggregateErrorView, type AggregateProgress } from '../../analytics/aggregate-run.ts'
import type { ReportPeriod } from '../report-period.ts'

/**
 * The sentence above 重试 when a report run failed (the report toolbar says 重新生成, not 重新分析).
 * Over the capacity limit there is no 重试: the same period fails the same way.
 * Only 全部时间 is pointed at a single year, without a promise (the
 * conversation cap does not depend on the period).
 */
export function reportFailureMessage(view: AggregateErrorView, period?: ReportPeriod): string {
  if (view.kind === 'timeout') return '读取超时，请稍后点“重试”。'
  if (view.kind === 'limit') return `聊天记录数据量超过单份报告的处理上限，无法生成这份报告。${period === 'all' ? '可以试试按单个年份生成。' : ''}`
  if (view.code === AGGREGATE_LIMIT) return '其他统计仍在进行，请稍后点“重试”。'
  if (view.kind === 'busy') return '后台正忙，请稍后点“重试”继续统计。'
  return '统计未完成。请确认当前账号可以正常读取聊天记录，然后点“重试”。'
}

/** The 双人报告 picker's ranking: 已取消, the capacity limit (no 重试), else the report sentences. */
export function pickerFailureMessage(view: AggregateErrorView, period: ReportPeriod): string {
  if (view.kind === 'canceled') return '已取消统计好友排行。'
  if (view.kind === 'limit') return `聊天记录数据量超过单次统计的处理上限，无法列出好友排行。${period === 'all' ? '可以试试改选单个年份。' : ''}`
  return reportFailureMessage(view)
}

/** 双人报告 counts one chat in a single step, so it has no "第 X / N 个会话". */
export function dualProgressCopy(progress: AggregateProgress | undefined): string {
  if (!progress || progress.total === null) return '正在准备…'
  return progress.done >= progress.total ? '正在生成报告…' : '正在统计你们的聊天…'
}
