import type { WeFlowLiteDualReport, DualPhrase, ReportFirstChat } from '../../../../../shared/aggregate-analysis.ts'
import { boundedRangeLabel } from '../annual-report/annual-chapters.ts'
import {
  dateLabel, daysSince, formatDuration, formatNumber, formatPercent, unixDate, weekdayHourLabel, withUnit, type SummaryLine
} from '../report-shell/report-format.ts'

/**
 * View models and copy for 双人报告 (alpha-dual-v1). Numbers come from the
 * data runtime; "你" is always the account owner and "TA" the friend.
 */

type Report = WeFlowLiteDualReport

export const DUAL_CHAPTERS = [
  { id: 'cover', title: '封面' },
  { id: 'first-chat', title: '故事的开始' },
  { id: 'rhythm', title: '作息波纹' },
  { id: 'initiative', title: '谁先开口' },
  { id: 'response', title: '回应的速度' },
  { id: 'streak', title: '聊天火花' },
  { id: 'phrases', title: '专属词典' },
  { id: 'totals', title: '数据归档' },
  { id: 'closing', title: '尾声' }
] as const

export type DualChapterId = typeof DUAL_CHAPTERS[number]['id']

/** 封面 question: the year, 全部时间 only for an unbounded report, else the days the report covers. */
export function coverQuestion(report: Pick<Report, 'year' | 'allTime' | 'fromUnixMs' | 'toUnixMs' | 'utcOffsetMinutes'>, name: string): string {
  if (report.year !== null) return `${report.year} 年，你和 ${name}`
  return report.allTime ? `你和 ${name}，全部时间` : `你和 ${name}，${boundedRangeLabel(report)}`
}

export function coverLead(report: Report, name: string): string {
  const { messages, firstMessageUnixMs, lastMessageUnixMs } = report.totals
  if (messages === 0) return `这段时间你和 ${name} 没有可统计的私聊消息。`
  const first = unixDate(firstMessageUnixMs, report.utcOffsetMinutes)
  const last = unixDate(lastMessageUnixMs, report.utcOffsetMinutes)
  const when = report.year !== null ? `${report.year} 年` : first && last ? `从${dateLabel(first)}到${dateLabel(last)}` : '这些年'
  return `${when}，你和 ${name} 一共聊了 ${withUnit(messages, '条')}消息。`
}

/** 故事的开始: the date, how long ago, and who sent the very first message. */
export function firstChatLead(first: ReportFirstChat, name: string, now = new Date()): string {
  const days = daysSince(first.date, now)
  const ago = days === null ? '' : days === 0 ? '就在今天。' : `距今 ${withUnit(days, '天')}。`
  const opener = first.messages[0]
  const who = opener?.direction === 2 ? '你' : opener?.direction === 1 ? name : ''
  return `你们的第一条消息在${dateLabel(first.date)}，${ago}${who ? `第一句话是${who}发的。` : ''}`
}

/** Bubble side: me on the right, the friend (or an unknown sender) on the left. */
export const bubbleSide = (direction: number) => direction === 2 ? 'mine' : direction === 1 ? 'peer' : 'unknown'

/** One row of the 聊天数据 ledger: 你 on the left, TA on the right, on the row's own scale. */
export type VersusRow = { label: string; unit: string; mine: number; peer: number }

const VERSUS_CATEGORIES = [
  { category: 'image', label: '图片', unit: '张' },
  { category: 'voice', label: '语音', unit: '条' },
  { category: 'video', label: '视频', unit: '个' },
  { category: 'emoji', label: '表情', unit: '个' }
] as const

/** 消息, 字数, then 图片 / 语音 / 视频 / 表情 by side; a row where both sides are 0 is left out. */
export function versusRows(report: Pick<Report, 'totals' | 'categories'>): VersusRow[] {
  const rows: VersusRow[] = [
    { label: '消息', unit: '条', mine: report.totals.sent, peer: report.totals.received },
    { label: '字数', unit: '字', mine: report.totals.wordsMine, peer: report.totals.wordsPeer },
    ...VERSUS_CATEGORIES.map(item => {
      const found = report.categories.find(entry => entry.category === item.category)
      return { label: item.label, unit: item.unit, mine: found?.sent ?? 0, peer: found?.received ?? 0 }
    })
  ]
  return rows.filter(row => row.mine > 0 || row.peer > 0)
}

/** Who sent how many, then the words typed; with no counted word on either side (no 字数 row) the words are left out. */
export function totalsLead(report: Pick<Report, 'totals'>, name: string): string {
  const t = report.totals
  const counts = `你发了 ${withUnit(t.sent, '条')}，${name} 发了 ${withUnit(t.received, '条')}`
  if (!hasWords(report)) return `${counts}。`
  return `${counts}；文字消息里你打了 ${withUnit(t.wordsMine, '个')}字，TA 打了 ${withUnit(t.wordsPeer, '个')}字。`
}

/** Whether either side typed a counted word, i.e. whether the ledger has a 字数 row. */
export const hasWords = (report: Pick<Report, 'totals'>) => report.totals.wordsMine > 0 || report.totals.wordsPeer > 0

/** Monthly 我 vs TA columns; month labels "M月" in a year, "YY/M" across years. */
export function monthlySeries(report: Report) {
  const sameYear = report.year !== null
  return report.monthly.map(item => {
    const [year, month] = item.month.split('-').map(Number)
    return {
      label: sameYear ? `${month}月` : `${String(year).slice(2)}/${month}`,
      title: `${year}年${month}月`,
      first: item.sent,
      second: item.received
    }
  })
}

export function nightLead(nightMessages: number): string {
  return nightMessages > 0 ? `深夜（00:00–05:59）你们一共聊了 ${withUnit(nightMessages, '条')}。` : '你们在深夜（00:00–05:59）没有聊过天。'
}

export type ReplySide = NonNullable<Report['response']['mine']>

export function replyFacts(side: ReplySide | null) {
  if (!side) return null
  return [
    { label: '平均', value: formatDuration(side.averageMs) },
    { label: '最快', value: formatDuration(side.fastestMs) },
    { label: '最慢', value: formatDuration(side.slowestMs) },
    { label: '回复次数', value: withUnit(side.count, '次') }
  ]
}

export function streakLead(streak: NonNullable<Report['streak']>): string {
  return `从${dateLabel(streak.startDate)}到${dateLabel(streak.endDate)}，你们连续 ${withUnit(streak.days, '天')}每天都有聊天。`
}

export function busiestDayLead(day: NonNullable<Report['busiestDay']>): string {
  return `${dateLabel(day.date)}是你们聊得最多的一天，共 ${withUnit(day.messages, '条')}消息。`
}

export type PhraseTab = 'shared' | 'mine' | 'peer'

export const PHRASE_TABS: readonly { id: PhraseTab; label: string; empty: string }[] = [
  { id: 'shared', label: '共同', empty: '没有你们都说过的短句。' },
  { id: 'mine', label: '我的专属', empty: '没有只属于你的短句。' },
  { id: 'peer', label: 'TA的专属', empty: '没有只属于 TA 的短句。' }
]

export function phraseList(phrases: Report['phrases'], tab: PhraseTab): DualPhrase[] {
  return tab === 'shared' ? phrases.shared : tab === 'mine' ? phrases.mineExclusive : phrases.peerExclusive
}

/** The count a row shows: both sides for 共同, the owner's side for 专属. */
export function phraseCount(phrase: DualPhrase, tab: PhraseTab): string {
  if (tab === 'shared') return `你 ${withUnit(phrase.mine, '次')} · TA ${withUnit(phrase.peer, '次')}`
  return tab === 'mine' ? withUnit(phrase.mine, '次') : withUnit(phrase.peer, '次')
}

export function phrasesLead(phrases: Report['phrases'], name: string): string {
  const top = phrases.shared[0]
  if (top) return `你们都说过的话里，「${top.text}」最常出现：你说了 ${withUnit(top.mine, '次')}，${name} 说了 ${withUnit(top.peer, '次')}。`
  const mine = phrases.mineExclusive[0], peer = phrases.peerExclusive[0]
  if (mine || peer) return [mine && `你常说「${mine.text}」（${withUnit(mine.mine, '次')}）`, peer && `${name} 常说「${peer.text}」（${withUnit(peer.peer, '次')}）`].filter(Boolean).join('，') + '。'
  return '没有重复出现的短句。'
}

/** 尾声 question: the year, or just the two of you for 全部时间. */
export const dualClosingQuestion = (report: Pick<Report, 'year'>, name: string) =>
  report.year !== null ? `你和 ${name} 的 ${report.year} 年，一页看完` : `你和 ${name}，一页看完`

/** 尾声 lead: the days and the messages, or that there is nothing to count. */
export function dualClosingLead(report: Pick<Report, 'year' | 'totals'>, name: string): string {
  const { messages, activeDays } = report.totals
  if (messages === 0) return `这段时间你和 ${name} 没有可统计的私聊消息。`
  return `${report.year !== null ? `${report.year} 年` : '这些年'}，你和 ${name} 在 ${withUnit(activeDays, '天')}里留下了 ${withUnit(messages, '条')}消息。`
}

/** The 尾声 summary index, in reading order; each line only when the report has its data. */
export function dualSummaryLines(report: Report, name: string): SummaryLine[] {
  const lines: SummaryLine[] = []
  const { firstChat, totals, heatmap, initiative, response, streak, busiestDay, phrases } = report
  if (firstChat) lines.push({ label: '第一条消息', value: dateLabel(firstChat.date) })
  if (totals.messages > 0) lines.push({ label: '消息', value: `${withUnit(totals.messages, '条')}（你 ${formatNumber(totals.sent)} · TA ${formatNumber(totals.received)}）` })
  if (heatmap.peak) lines.push({ label: '最常聊天', value: weekdayHourLabel(heatmap.peak.weekday, heatmap.peak.hour) })
  if (initiative.rateMine !== null) lines.push({ label: '你先开口', value: formatPercent(initiative.rateMine) })
  if (response.mine) lines.push({ label: `你回 ${name}`, value: formatDuration(response.mine.averageMs) })
  if (response.peer) lines.push({ label: `${name} 回你`, value: formatDuration(response.peer.averageMs) })
  if (streak) lines.push({ label: '最长连续', value: withUnit(streak.days, '天') })
  if (busiestDay) lines.push({ label: '聊得最多的一天', value: `${dateLabel(busiestDay.date)} · ${withUnit(busiestDay.messages, '条')}` })
  if (phrases.shared[0]) lines.push({ label: '最常说', value: `「${phrases.shared[0].text}」` })
  return lines
}
