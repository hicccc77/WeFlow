import type { AggregateCategoryId, WeFlowLiteAnnualReportV2 } from '../../../../../shared/aggregate-analysis.ts'
import { aggregateReadFailureNotice } from '../../../../../shared/aggregate-read-failures.ts'
import { CATEGORY_LABELS } from '../../analytics/aggregate-report.ts'
import {
  dateLabel, dateRangeLabel, daysInYear, formatDuration, formatNumber, formatPercent, ratio, unixDate, weekdayHourLabel, withUnit, type ReportTile, type SummaryLine
} from '../report-shell/report-format.ts'

/**
 * View models and copy for 年度报告 (alpha-annual-v2). The data runtime computed
 * every number; this file only words them. Every sentence is built from the
 * report, so a value that is missing yields an honest "没有…" line instead of
 * a made-up claim.
 */

type Report = WeFlowLiteAnnualReportV2

export const ANNUAL_CHAPTERS = [
  { id: 'cover', title: '年度报告' },
  { id: 'overview', title: '消息报告' },
  { id: 'rhythm', title: '深夜' },
  { id: 'top-friends', title: '聊天排行' },
  { id: 'companions', title: '时间的长河' },
  { id: 'balance', title: '有来有往' },
  { id: 'style', title: '我的风格' },
  { id: 'streak', title: '聊天火花' },
  { id: 'fading', title: '渐渐少聊的人' },
  { id: 'phrases', title: '我的词云' },
  { id: 'closing', title: '旅程的终点' }
] as const

export type AnnualChapterId = typeof ANNUAL_CHAPTERS[number]['id']

/** "这一年" for a year, "这些年" for 全部时间 or any other range. */
export const spanWord = (report: Pick<Report, 'year'>) => report.year !== null ? '这一年' : '这些年'

/** 概览 headline sentence. */
export function overviewLead(report: Report): string {
  const { totalMessages, friends, firstMessageUnixMs, lastMessageUnixMs } = report.overview
  if (totalMessages === 0) return '这段时间没有可统计的私聊消息。'
  const first = unixDate(firstMessageUnixMs, report.utcOffsetMinutes)
  const last = unixDate(lastMessageUnixMs, report.utcOffsetMinutes)
  const when = report.year !== null ? `${report.year} 年` : first && last ? `从${dateLabel(first)}到${dateLabel(last)}` : '这些年'
  return `${when}，你和 ${formatNumber(friends)} 位好友在私聊里收发了 ${withUnit(totalMessages, '条')}消息。`
}

/** 我发出 / 我收到 split. */
export function overviewDirectionLine(report: Report): string {
  const { sentMessages, receivedMessages } = report.overview
  return `其中你发出 ${withUnit(sentMessages, '条')}，收到 ${withUnit(receivedMessages, '条')}。`
}

/** The 概览 strip: 我发出 · 我收到 (quantity), 聊过的好友 (people), 活跃天数 (time; out of the whole year in year mode). */
export function overviewTiles(report: Report): ReportTile[] {
  const o = report.overview
  return [
    { label: '我发出', value: formatNumber(o.sentMessages), unit: '条', accent: 'quantity' },
    { label: '我收到', value: formatNumber(o.receivedMessages), unit: '条', accent: 'quantity' },
    { label: '聊过的好友', value: formatNumber(o.friends), unit: '位', accent: 'people' },
    { label: '活跃天数', value: formatNumber(o.activeDays), unit: '天', accent: 'time', hint: report.year !== null ? `全年 ${daysInYear(report.year)} 天` : undefined }
  ]
}

/** The first and the last message of the period, in the report's offset (null without messages). */
export function overviewSpan(report: Report): { first: string; last: string } | null {
  const first = unixDate(report.overview.firstMessageUnixMs, report.utcOffsetMinutes)
  const last = unixDate(report.overview.lastMessageUnixMs, report.utcOffsetMinutes)
  return first && last ? { first, last } : null
}

/** Message types with at least one message, largest first; the long tail folds into 其他. */
export function categoryRows(categories: readonly { category: AggregateCategoryId; messages: number }[], limit = 7) {
  const named = categories.filter(item => item.category !== 'other' && item.messages > 0).sort((a, b) => b.messages - a.messages)
  const rows = named.slice(0, limit).map(item => ({ label: CATEGORY_LABELS[item.category], value: item.messages }))
  const folded = named.slice(limit).reduce((sum, item) => sum + item.messages, 0) + (categories.find(item => item.category === 'other')?.messages ?? 0)
  return folded > 0 ? [...rows, { label: CATEGORY_LABELS.other, value: folded }] : rows
}

/** 聊得最多的人: rank, counts and the 我发 part of each bar. */
export function topFriendRows(report: Report) {
  const max = report.topFriends[0]?.messages ?? 0
  return report.topFriends.map((friend, index) => ({
    ...friend,
    rank: index + 1,
    barPercent: max > 0 ? Math.round(friend.messages / max * 1000) / 10 : 0,
    sentPercent: friend.sent + friend.received > 0 ? Math.round(friend.sent / (friend.sent + friend.received) * 1000) / 10 : 0
  }))
}

/** The name of the list under the podium, by the ranks it holds: up to ten friends reach the report, often fewer. */
export function rankListLabel(rows: readonly { rank: number }[]): string {
  const last = rows[rows.length - 1]?.rank ?? 0
  return last > 4 ? `第 4 到第 ${last} 名` : '第 4 名'
}

export function topFriendLead(name: string, friend: Report['topFriends'][number], totalMessages: number): string {
  return `你和 ${name} 聊得最多：一共 ${withUnit(friend.messages, '条')}，其中你发了 ${withUnit(friend.sent, '条')}，TA 发了 ${withUnit(friend.received, '条')}，`
    + `占你全部私聊消息的 ${formatPercent(ratio(friend.messages, totalMessages))}。`
}

export type CompanionCell = {
  period: string
  label: string
  state: 'friend' | 'empty' | 'future'
  conversationId: string | null
  displayName: string
  messages: number
  periodMessages: number
  /** The friend's share of every private message in the period. */
  share: number
}

/** "M月" in a year, "YYYY年" for 全部时间, "YYYY年M月" for any other range. */
export function companionLabel(period: string, year: number | null): string {
  if (/^\d{4}$/.test(period)) return `${period}年`
  const [y, m] = period.split('-').map(Number)
  return year !== null && y === year ? `${m}月` : `${y}年${m}月`
}

const monthKey = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

/** One cell per period; months after this one show 还没到 rather than 没有私聊. */
export function companionCells(report: Report, now = new Date()): CompanionCell[] {
  const current = monthKey(now)
  return report.monthlyCompanions.map(item => {
    const friend = item.periodMessages > 0 && item.conversationId !== null
    const future = !friend && /^\d{4}-\d{2}$/.test(item.period) && item.period > current
    return {
      period: item.period,
      label: companionLabel(item.period, report.year),
      state: friend ? 'friend' : future ? 'future' : 'empty',
      conversationId: friend ? item.conversationId : null,
      displayName: item.displayName ?? '',
      messages: item.messages ?? 0,
      periodMessages: item.periodMessages,
      share: friend ? ratio(item.messages ?? 0, item.periodMessages) : 0
    }
  })
}

/** Whether each cell continues a run: the same friend led the previous period too (drawn as a line between avatars). */
export function companionRuns(cells: readonly CompanionCell[]): boolean[] {
  return cells.map((cell, index) => {
    const previous = cells[index - 1]
    return cell.state === 'friend' && previous?.state === 'friend' && cell.conversationId !== null && previous.conversationId === cell.conversationId
  })
}

/** The friend who led the most periods; ties go to the earlier first win. */
export function companionChampion(cells: readonly CompanionCell[]) {
  const wins = new Map<string, { conversationId: string; displayName: string; wins: number }>()
  for (const cell of cells) {
    if (cell.state !== 'friend' || !cell.conversationId) continue
    const entry = wins.get(cell.conversationId) ?? { conversationId: cell.conversationId, displayName: cell.displayName, wins: 0 }
    entry.wins += 1
    wins.set(cell.conversationId, entry)
  }
  let best: { conversationId: string; displayName: string; wins: number } | null = null
  for (const entry of wins.values()) if (!best || entry.wins > best.wins) best = entry
  return { champion: best, distinct: wins.size, filled: cells.filter(cell => cell.state === 'friend').length }
}

/** Unit words: a year has months, 全部时间 has years. */
export const companionUnit = (report: Pick<Report, 'year' | 'monthlyCompanions'>) =>
  report.monthlyCompanions.every(item => /^\d{4}$/.test(item.period)) && report.monthlyCompanions.length > 0 ? { count: '年', each: '当年' } : { count: '个月', each: '当月' }

export function companionLead(summary: ReturnType<typeof companionChampion>, championName: string, unit: { count: string }): string {
  const { champion, distinct, filled } = summary
  if (!champion || filled === 0) return '这段时间没有私聊消息。'
  // One period with messages has one leader: nothing "differs" between periods.
  if (filled === 1) return `只有 1 ${unit.count}有私聊，那${unit.count === '年' ? '一年' : '个月'}和你聊得最多的是 ${championName}。`
  if (champion.wins >= 2) {
    const others = distinct > 1 ? `另有 ${distinct - 1} 位好友各在某些时候排第一。` : '每一段都是 TA。'
    return `在有私聊的 ${filled} ${unit.count}里，${championName} 有 ${champion.wins} ${unit.count}是和你聊得最多的人；${others}`
  }
  return `在有私聊的 ${filled} ${unit.count}里，每一段陪你聊得最多的人都不一样，一共 ${distinct} 位。`
}

/** "{subject}最常在周三 22:00–23:00 聊天，这一小时累计 N 条消息。" */
export function peakLead(peak: Report['heatmap']['peak'], subject: string): string {
  if (!peak) return '没有可以统计时段的消息。'
  return `${subject}最常在${weekdayHourLabel(peak.weekday, peak.hour)}聊天，这个时段累计 ${withUnit(peak.messages, '条')}消息。`
}

export function nightCompanionLead(name: string, night: NonNullable<Report['nightCompanion']>): string {
  return `深夜（00:00–05:59）陪你聊天最多的是 ${name}：${withUnit(night.nightMessages, '条')}，占所有深夜私聊的 ${formatPercent(night.share)}。`
}

export function nightShareLine(report: Report): string | null {
  if (report.nightShareOfAll === null || !report.nightCompanion) return null
  return `你的私聊里，深夜消息一共 ${withUnit(report.nightCompanion.totalNightMessages, '条')}，占全部的 ${formatPercent(report.nightShareOfAll)}。`
}

/** Who usually speaks first, worded by the actual rate (a majority needs at least 55%). */
export function initiativeVerdict(rateMine: number | null, peer: string): string {
  if (rateMine === null) return '没有足够的对话来判断谁先开口。'
  if (rateMine >= 0.55) return '多数时候是你先开口。'
  if (rateMine <= 0.45) return `多数时候是${peer}先开口。`
  return `你和${peer}先开口的次数差不多。`
}

export function initiativeLead(startsMine: number, startsPeer: number, rateMine: number | null, peer: string): string {
  if (rateMine === null) return initiativeVerdict(null, peer)
  return `你开启了 ${withUnit(startsMine, '段')}对话，${peer}开启了 ${withUnit(startsPeer, '段')}，${initiativeVerdict(rateMine, peer)}`
}

export function topInitiatedLead(name: string, item: NonNullable<Report['initiative']['topInitiated']>): string {
  return `你最常主动找的是 ${name}：你先开口 ${withUnit(item.startsMine, '次')}，TA 先开口 ${withUnit(item.startsPeer, '次')}。`
}

/** Compares average reply times; within 15% (or 30 秒) counts as about the same. */
export function responseVerdict(mine: number | null, peer: number | null, peerWord: string): string | null {
  if (mine === null || peer === null) return null
  if (Math.abs(mine - peer) < Math.max(30_000, Math.max(mine, peer) * 0.15)) return `你和${peerWord}的回复速度差不多。`
  return mine < peer ? `你通常比${peerWord}回得快。` : `${peerWord}通常比你回得快。`
}

export function responseLead(response: Report['response'], peerWord: string): string {
  const { mine, peer } = response
  if (!mine && !peer) return '没有足够的回复记录。'
  const parts = [
    mine ? `你回复${peerWord}平均用时 ${formatDuration(mine.averageMs)}（${withUnit(mine.count, '次')}）` : `没有你回复${peerWord}的记录`,
    peer ? `${peerWord}回复你平均用时 ${formatDuration(peer.averageMs)}（${withUnit(peer.count, '次')}）` : `没有${peerWord}回复你的记录`
  ]
  const verdict = responseVerdict(mine?.averageMs ?? null, peer?.averageMs ?? null, peerWord)
  return `${parts.join('；')}。${verdict ?? ''}`
}

export function fastestFriendLead(name: string, item: NonNullable<Report['response']['fastestFriend']>): string {
  return `在你回复过至少 10 次的好友里，你回 ${name} 最快：平均 ${formatDuration(item.averageMs)}，共 ${withUnit(item.replies, '次')}。`
}

export function balanceLead(name: string, item: NonNullable<Report['balancedFriend']>): string {
  return `你给 ${name} 发了 ${withUnit(item.sent, '条')}，TA 给你发了 ${withUnit(item.received, '条')}，`
    + `较少的一方是较多一方的 ${formatPercent(item.balance)}，是收发最接近的一位。`
}

export function streakLead(name: string, streak: NonNullable<Report['streak']>): string {
  return `你和 ${name} 从${dateLabel(streak.startDate)}到${dateLabel(streak.endDate)}，连续 ${withUnit(streak.days, '天')}每天都有聊天。`
}

export function accountStreakLead(streak: NonNullable<Report['accountStreak']>): string {
  return `你自己最长连续 ${withUnit(streak.days, '天')}，每天都至少和一位好友聊过（${dateRangeLabel(streak.startDate, streak.endDate)}）。`
}

export function busiestDayLead(day: NonNullable<Report['busiestDay']>, topName: string | null): string {
  const top = day.topFriend && topName ? `这一天聊得最多的是 ${topName}，${withUnit(day.topFriend.messages, '条')}。` : ''
  return `${dateLabel(day.date)}是你私聊最多的一天，共 ${withUnit(day.messages, '条')}消息。${top}`
}

export function fadingLead(name: string, fading: NonNullable<Report['fadingFriend']>): string {
  const late = fading.lateMessages > 0 ? `只聊了 ${withUnit(fading.lateMessages, '条')}` : '没有再聊过'
  return `${dateRangeLabel(fading.earlyStart, fading.earlyEnd)}，你和 ${name} 聊了 ${withUnit(fading.earlyMessages, '条')}；`
    + `${dateRangeLabel(fading.lateStart, fading.lateEnd)}，${late}。想念的话，可以打个招呼。`
}

export function fadingThreshold(report: Pick<Report, 'allTime'>): number {
  return report.allTime ? 100 : 80
}

export function phraseLead(phrases: Report['phrases']): string {
  const [first, second] = phrases
  if (!first) return '没有重复出现 2 次以上的短句。'
  const next = second ? `，其次是「${second.text}」（${withUnit(second.count, '次')}）` : ''
  return `你发出的消息里，「${first.text}」出现了 ${withUnit(first.count, '次')}${next}。`
}

/** 朋友圈 post kinds by TimelineObject ContentObject.type (WCD / WeFlow-Lite moments use the same codes); any other kind is 其他. */
const POST_TYPE_LABELS: Readonly<Record<number, string>> = {
  1: '图片', 2: '文字', 3: '链接', 4: '音乐', 5: '分享', 15: '视频', 28: '视频号', 34: '视频号直播', 42: '音乐', 54: '实况照片'
}

export const postTypeLabel = (type: number) => POST_TYPE_LABELS[type] ?? '其他'

/** Post kinds largest first; unknown kinds merge into one 其他 row. */
export function postTypeRows(postTypes: readonly { contentType: number; count: number }[]) {
  const merged = new Map<string, number>()
  for (const item of postTypes) if (item.count > 0) merged.set(postTypeLabel(item.contentType), (merged.get(postTypeLabel(item.contentType)) ?? 0) + item.count)
  return [...merged].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
}

export function momentsLead(moments: NonNullable<Report['moments']>): string {
  if (moments.status !== 'ok') return '没有读取到朋友圈数据。'
  return `你发了 ${withUnit(moments.posts, '条')}朋友圈，收到 ${withUnit(moments.likesReceived, '个')}赞；你给别人点了 ${withUnit(moments.likesGiven, '个')}赞。`
}

/** 尾声: one line from the data, then the summary index. */
export function closingLead(report: Report): string {
  const { totalMessages, friends } = report.overview
  if (totalMessages === 0) return '这段时间没有可统计的私聊消息。'
  return `${report.year !== null ? `${report.year} 年` : '这些年'}，你和 ${formatNumber(friends)} 位好友留下了 ${withUnit(totalMessages, '条')}私聊消息。`
}

/** 尾声 question: the year, or 这些年 for 全部时间. */
export const closingQuestion = (report: Pick<Report, 'year'>) => report.year !== null ? `${report.year} 年的私聊，一页看完` : '这些年的私聊，一页看完'

/** The 尾声 summary index, in reading order; each line only when the report has its data. */
export function annualSummaryLines(report: Report): SummaryLine[] {
  const lines: SummaryLine[] = []
  const { overview, topFriends, heatmap, initiative, response, streak, busiestDay, phrases, moments } = report
  if (overview.totalMessages > 0) lines.push({ label: '私聊消息', value: withUnit(overview.totalMessages, '条') })
  if (overview.friends > 0) lines.push({ label: '聊过的好友', value: withUnit(overview.friends, '位') })
  const top = topFriends[0]
  if (top) lines.push({ label: '聊得最多', value: withUnit(top.messages, '条'), person: { conversationId: top.conversationId, displayName: top.displayName } })
  if (heatmap.peak) lines.push({ label: '最常聊天', value: weekdayHourLabel(heatmap.peak.weekday, heatmap.peak.hour) })
  if (initiative.rateMine !== null) lines.push({ label: '你先开口', value: formatPercent(initiative.rateMine) })
  if (response.mine) lines.push({ label: '你的平均回复', value: formatDuration(response.mine.averageMs) })
  if (streak) lines.push({ label: '最长连续', value: withUnit(streak.days, '天'), person: { conversationId: streak.conversationId, displayName: streak.displayName } })
  if (busiestDay) lines.push({ label: '私聊最多的一天', value: `${dateLabel(busiestDay.date)} · ${withUnit(busiestDay.messages, '条')}` })
  if (phrases[0]) lines.push({ label: '口头禅', value: `「${phrases[0].text}」 ${withUnit(phrases[0].count, '次')}` })
  if (moments?.status === 'ok') lines.push({ label: '朋友圈', value: withUnit(moments.posts, '条') })
  return lines
}

/** The banner above a report whose numbers miss some chats; null when every chat was read. */
export function reportPartialFailure(report: Pick<Report, 'conversationsFailed' | 'readFailureReasons'>): string | null {
  const details = aggregateReadFailureNotice(report.readFailureReasons)
  return report.conversationsFailed > 0 ? `有 ${formatNumber(report.conversationsFailed)} 个会话读取失败，报告里的数字不包含这些会话。${details ? `原因：${details}。` : ''}` : null
}

/** "2025年3月1日至2025年5月31日": the days a bounded range that is not a whole year covers, in the report's offset. */
export function boundedRangeLabel(report: Pick<Report, 'fromUnixMs' | 'toUnixMs' | 'utcOffsetMinutes'>): string {
  const from = unixDate(report.fromUnixMs, report.utcOffsetMinutes)
  const to = report.toUnixMs !== null ? unixDate(report.toUnixMs - 1, report.utcOffsetMinutes) : null
  return `${from ? dateLabel(from) : '最早'}至${to ? dateLabel(to) : '现在'}`
}
