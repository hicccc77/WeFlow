import type { AggregateCategoryId, AggregateDirectionCounts, WeFlowLiteAggregateReport } from '../../../../shared/aggregate-analysis.ts'
import { aggregateReadFailureNotice } from '../../../../shared/aggregate-read-failures.ts'
import { formatCount, hourRangeLabel } from '../../components/charts/chart-scale.ts'
import { sharePercent, type DonutSlice } from '../../components/charts/donut-layout.ts'
import type { SparkPoint } from '../../components/charts/sparkline-layout.ts'
import type { TooltipRow } from '../../components/ui/tooltip/tooltip-content.ts'

/**
 * View models for the count-only aggregate report. The data runtime owns the
 * categorisation and every count; this file only labels, folds and divides
 * numbers the report already carries.
 */

export const CATEGORY_LABELS: Readonly<Record<AggregateCategoryId, string>> = {
  text: '文字', image: '图片', voice: '语音', video: '视频', emoji: '表情', link: '链接', file: '文件',
  mini_program: '小程序', location: '位置', call: '通话', transfer: '转账', red_packet: '红包', card: '名片',
  pat: '拍一拍', other: '其他'
}

/** Categories that keep one colour across ranges, so 文字 is always the same hue. */
const FIXED_TONES: Partial<Record<AggregateCategoryId, number>> = { text: 1, image: 2, voice: 3, video: 4, emoji: 5, link: 6 }
/** The main categories compared side by side in 发出与收到. */
export const DIRECTION_CATEGORIES: readonly AggregateCategoryId[] = ['text', 'image', 'voice', 'video', 'emoji']
export const DONUT_TOP = 6

export type CategorySlice = DonutSlice & { id: AggregateCategoryId | 'folded'; tone: number | 'other' }

/**
 * 消息类型 donut: zero categories hidden, the six largest named, everything
 * else (including the report's own 其他) folded into one neutral 其他 slice.
 * Main categories keep a fixed hue; any other named category takes a free one.
 */
export function categorySlices(categories: WeFlowLiteAggregateReport['categories'], top = DONUT_TOP): CategorySlice[] {
  const named = categories.filter(item => item.category !== 'other' && item.messages > 0)
    .map((item, order) => ({ ...item, order }))
    .sort((a, b) => b.messages - a.messages || a.order - b.order)
  const shown = named.slice(0, top)
  const folded = named.slice(top).reduce((sum, item) => sum + item.messages, 0)
    + (categories.find(item => item.category === 'other')?.messages ?? 0)
  const used = new Set(shown.map(item => FIXED_TONES[item.category]).filter((tone): tone is number => tone !== undefined))
  const free = [7, 8, 1, 2, 3, 4, 5, 6].filter(tone => !used.has(tone))
  const slices: CategorySlice[] = shown.map(item => ({
    id: item.category, label: CATEGORY_LABELS[item.category], value: item.messages,
    tone: FIXED_TONES[item.category] ?? free.shift() ?? 'other'
  }))
  if (folded > 0) slices.push({ id: 'folded', label: CATEGORY_LABELS.other, value: folded, tone: 'other' })
  return slices
}

/** 发出与收到 per main category, for PairedBars (我 vs 对方/好友). */
export function directionRows(categories: WeFlowLiteAggregateReport['categories']) {
  return DIRECTION_CATEGORIES.map(id => {
    const item = categories.find(category => category.category === id)
    return { label: CATEGORY_LABELS[id], first: item?.sent ?? 0, second: item?.received ?? 0 }
  })
}

export const directionTotal = (counts: AggregateDirectionCounts) => counts.sent + counts.received + counts.unknown

const pad = (n: number) => String(n).padStart(2, '0')

/** Local date 'YYYY-MM-DD' of a timestamp in the offset the report was computed in. */
export function reportDate(unixMs: number | null, utcOffsetMinutes: number): string | null {
  if (unixMs === null || !Number.isFinite(unixMs) || unixMs <= 0) return null
  const shifted = new Date(unixMs + utcOffsetMinutes * 60_000)
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

const isoParts = (date: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null
}

/** 'YYYY-MM-DD' → 'YYYY年M月D日 周X'. */
export function dayLabel(date: string): string {
  const parts = isoParts(date)
  if (!parts) return date
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
  return `${parts.year}年${parts.month}月${parts.day}日 ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][weekday]}`
}

/** 'YYYY-MM-DD' → 'YYYY年M月D日'; anything else is shown as is. */
export function dateLabel(date: string): string {
  const parts = isoParts(date)
  return parts ? `${parts.year}年${parts.month}月${parts.day}日` : date
}

/**
 * A date span in Chinese: "2016年4月2日 至 2026年10月3日". The second year is dropped when
 * both dates fall in the same year ("2024年2月1日 至 3月12日"); one day is one date.
 */
export function spanLabel(first: string | null, last: string | null): string | null {
  if (!first || !last) {
    const only = first ?? last
    return only ? dateLabel(only) : null
  }
  if (first === last) return dateLabel(first)
  const from = isoParts(first), to = isoParts(last)
  if (from && to && from.year === to.year) return `${dateLabel(first)} 至 ${to.month}月${to.day}日`
  return `${dateLabel(first)} 至 ${dateLabel(last)}`
}

export type RankingRow = {
  rank: number
  conversationId: string
  displayName: string
  messages: number
  sent: number
  received: number
  activeDays: number
  /** Share of all counted messages, one decimal. */
  share: number
  /** Width of this row's bar relative to the first row, 0–100. */
  barPercent: number
  /** Sent part of sent + received, 0–100. */
  sentPercent: number
  lastDate: string | null
}

/** 聊天排行 rows, in report order (descending by messages). */
export function rankingRows(report: Pick<WeFlowLiteAggregateReport, 'topConversations' | 'totalMessages' | 'utcOffsetMinutes'>): RankingRow[] {
  const max = report.topConversations[0]?.messages ?? 0
  return report.topConversations.map((item, index) => ({
    rank: index + 1,
    conversationId: item.conversationId,
    displayName: item.displayName || item.conversationId,
    messages: item.messages,
    sent: item.sent,
    received: item.received,
    activeDays: item.activeDays,
    share: sharePercent(item.messages, report.totalMessages),
    barPercent: max > 0 ? Math.round(item.messages / max * 1000) / 10 : 0,
    sentPercent: item.sent + item.received > 0 ? Math.round(item.sent / (item.sent + item.received) * 1000) / 10 : 0,
    lastDate: reportDate(item.lastMessageUnixMs, report.utcOffsetMinutes)
  }))
}

export type SenderRow = { rank: number; senderId: string; messages: number; isSelf: boolean; share: number; barPercent: number }

/** 发言排行 rows; names and avatars are resolved separately from the member list. */
export function senderRows(report: Pick<WeFlowLiteAggregateReport, 'topSenders' | 'totalMessages'>): SenderRow[] {
  const max = report.topSenders[0]?.messages ?? 0
  return report.topSenders.map((item, index) => ({
    rank: index + 1, senderId: item.senderId, messages: item.messages, isSelf: item.isSelf,
    share: sharePercent(item.messages, report.totalMessages),
    barPercent: max > 0 ? Math.round(item.messages / max * 1000) / 10 : 0
  }))
}

/** Rows shown for a ranking with "显示更多" in pages of 20. */
export const RANKING_PAGE = 20

/** Total messages per local day, for the calendar heatmap. */
export function dailyTotals(daily: WeFlowLiteAggregateReport['daily']): Record<string, number> {
  return Object.fromEntries(daily.map(day => [day.date, directionTotal(day)]))
}

/** Years present in `daily`, newest first; the calendar defaults to the first. */
export function calendarYears(daily: WeFlowLiteAggregateReport['daily']): number[] {
  const years = new Set<number>()
  for (const day of daily) {
    const year = Number(day.date.slice(0, 4))
    if (Number.isInteger(year) && year > 0) years.add(year)
  }
  return [...years].sort((a, b) => b - a)
}

/**
 * A time bar's tooltip rows: 消息 in the chart's ink, 我发出 and 收到 in the two series
 * colours, then its share of every message on the chart.
 */
export function directionDetail(counts: AggregateDirectionCounts, total: number): TooltipRow[] {
  const value = directionTotal(counts)
  return [
    { label: '消息', value: `${formatCount(value)} 条`, swatch: 'ink' },
    { label: '我发出', value: `${formatCount(counts.sent)} 条`, swatch: 'first' },
    { label: '收到', value: `${formatCount(counts.received)} 条`, swatch: 'second' },
    { label: '占全部', value: `${sharePercent(value, total)}%` }
  ]
}

/** 24 小时 bars: the hour on the axis, its range as the tooltip pill, then the direction rows. */
export function hourlyBars(hourly: WeFlowLiteAggregateReport['hourly']) {
  const total = hourly.reduce((sum, item) => sum + directionTotal(item), 0)
  return hourly.map(item => ({ label: String(item.hour), value: directionTotal(item), title: hourRangeLabel(item.hour), detail: directionDetail(item, total) }))
}

export const monthlyCounts = (monthly: WeFlowLiteAggregateReport['monthly']) => monthly.map(item => ({ month: item.month, count: directionTotal(item) }))

/** 'YYYY-MM' → 'YYYY年M月'; anything else is shown as is. */
export const monthLabel = (month: string) => /^\d{4}-\d{2}$/.test(month) ? `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月` : month

/** The 总览 sparkline: one point per month, and none until there are at least three months. */
export function monthSparkline(monthly: WeFlowLiteAggregateReport['monthly']): SparkPoint[] {
  if (monthly.length < 3) return []
  return monthly.map(item => ({ label: item.month, value: directionTotal(item), title: monthLabel(item.month) }))
}

export type AggregateHighlights = {
  busiestDay: { date: string; label: string; messages: number } | null
  peakHour: { hour: number; label: string; messages: number; share: number } | null
  lateNight: { messages: number; share: number }
  dailyAverage: number | null
  topConversation: { conversationId: string; displayName: string; messages: number; share: number } | null
}

/** 高光时刻: derived only from counts the report already holds. */
export function aggregateHighlights(report: WeFlowLiteAggregateReport): AggregateHighlights {
  const hours = report.hourly.map(item => ({ hour: item.hour, messages: directionTotal(item) }))
  const peak = hours.reduce<{ hour: number; messages: number } | null>((best, item) => item.messages > (best?.messages ?? 0) ? item : best, null)
  const lateNight = hours.filter(item => item.hour >= 0 && item.hour < 6).reduce((sum, item) => sum + item.messages, 0)
  const top = report.topConversations[0]
  return {
    busiestDay: report.busiestDay && report.busiestDay.messages > 0
      ? { date: report.busiestDay.date, label: dayLabel(report.busiestDay.date), messages: report.busiestDay.messages } : null,
    peakHour: peak ? { hour: peak.hour, label: hourRangeLabel(peak.hour), messages: peak.messages, share: sharePercent(peak.messages, report.totalMessages) } : null,
    lateNight: { messages: lateNight, share: sharePercent(lateNight, report.totalMessages) },
    dailyAverage: report.activeDays > 0 ? Math.round(report.totalMessages / report.activeDays * 10) / 10 : null,
    topConversation: top && top.messages > 0
      ? { conversationId: top.conversationId, displayName: top.displayName || top.conversationId, messages: top.messages, share: sharePercent(top.messages, report.totalMessages) }
      : null
  }
}

/** 总览 captions in Chinese dates: the span of the counted messages and of the longest streak. */
export function reportSpans(report: WeFlowLiteAggregateReport) {
  return {
    messages: spanLabel(reportDate(report.firstMessageUnixMs, report.utcOffsetMinutes), reportDate(report.lastMessageUnixMs, report.utcOffsetMinutes)),
    streak: report.longestStreakDays > 0 ? spanLabel(report.longestStreakStart, report.longestStreakEnd) : null
  }
}

/** A group's identified speakers: Engine ranks at most 200, `distinctSenders` counts them all. */
const speakerCount = (report: Pick<WeFlowLiteAggregateReport, 'topSenders' | 'distinctSenders'>) => Math.max(report.distinctSenders, report.topSenders.length)

/** 我的发言排名: the owner's place among a group's ranked senders; null when they are not among them. */
export function selfSenderRank(report: Pick<WeFlowLiteAggregateReport, 'topSenders' | 'distinctSenders'>): { rank: number; senders: number } | null {
  const index = report.topSenders.findIndex(sender => sender.isSelf && sender.messages > 0)
  if (index < 0) return null
  return { rank: index + 1, senders: speakerCount(report) }
}

/**
 * 发言排行's aside, in parts that wrap only between them: every identified speaker, the
 * same total as 总览, then how many the list shows when Engine capped the ranking.
 */
export function senderRankingAside(report: Pick<WeFlowLiteAggregateReport, 'topSenders' | 'distinctSenders'>): string[] {
  const speakers = speakerCount(report)
  const listed = report.topSenders.length
  return speakers > listed ? [`共 ${formatCount(speakers)} 位，`, `列出前 ${formatCount(listed)} 位`] : [`共 ${formatCount(speakers)} 位`]
}

/** The banner above a report that left out conversations it could not read; null when none failed. */
export function partialFailureNotice(report: Pick<WeFlowLiteAggregateReport, 'conversationsFailed' | 'readFailureReasons'>): string | null {
  if (!(report.conversationsFailed > 0)) return null
  const details = aggregateReadFailureNotice(report.readFailureReasons)
  return `有 ${report.conversationsFailed.toLocaleString('zh-CN')} 个会话读取失败，下面的数字不包含这些会话。${details ? `原因：${details}。` : ''}`
}

/** Copy for a finished report with no messages; failed reads are named instead of blaming the range. */
export function emptyReportCopy(report: Pick<WeFlowLiteAggregateReport, 'conversationsAnalyzed' | 'conversationsFailed'>, rangeLabel: string): { title: string; description: string } {
  if (report.conversationsFailed > 0) {
    return { title: '没有读取到可统计的消息', description: `${report.conversationsFailed.toLocaleString('zh-CN')} 个会话读取失败，请点“重新分析”重试。` }
  }
  return { title: `${rangeLabel}没有可统计的消息`, description: report.conversationsAnalyzed ? '换个时间范围试试。' : '没有找到可参与统计的会话。' }
}

/** "更新于 …" for when the report's run finished, possibly in an earlier session; null without a time. */
export function aggregateUpdatedLabel(updatedAt: number | null, now = Date.now()): string | null {
  const when = finishedAtText(updatedAt, now)
  return when && `更新于 ${when}`
}

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

/**
 * A finished run's time on the local clock: "HH:mm" today, "昨天 HH:mm",
 * "M月D日 HH:mm" earlier this year, else "YYYY年M月D日". Null without a time.
 */
export function finishedAtText(at: number | null, now = Date.now()): string | null {
  if (!at || !Number.isFinite(at)) return null
  const date = new Date(at)
  const today = new Date(now)
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const days = Math.round((dayStart(today) - dayStart(date)) / 86_400_000)
  if (days === 0) return time
  if (days === 1) return `昨天 ${time}`
  if (date.getFullYear() === today.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}
