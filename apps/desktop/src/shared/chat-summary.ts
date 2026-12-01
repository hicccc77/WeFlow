/**
 * AI 群聊总结 / 聊天总结: one stateless structured model turn over a time range of
 * one chat, kept per conversation and shown as topic cards (WeFlow's 会议纪要 cards,
 * and the 群聊精华 digest the WeChat summary bots share).
 */

/**
 * One topic. `emoji`, `heat` (1–5), `timeRange` and `summary` come with the 群聊精华
 * styles and are absent on 会议纪要 summaries and on records kept before them.
 */
export type ChatSummaryTopic = {
  title: string; participants: string[]; keyPoints: string[]; conclusion: string
  emoji?: string; heat?: number; timeRange?: string; summary?: string
}

/**
 * How a summary reads, after the group-digest prompts shared around WeChat bots
 * (话题 + 🔥热度 + 时间段 + 经过 + 点评): 精华 tells the story, 纪要 keeps the
 * minutes layout, 轻松 is the digest in a chattier voice.
 */
export type ChatSummaryStyle = 'digest' | 'minutes' | 'casual'
export const CHAT_SUMMARY_STYLES: readonly { id: ChatSummaryStyle; label: string; description: string }[] = [
  { id: 'digest', label: '群聊精华', description: '像群友讲给没看群的人听：话题、热度、经过和点评' },
  { id: 'minutes', label: '会议纪要', description: '参与者、关键/矛盾点和结论，适合工作群' },
  { id: 'casual', label: '轻松吐槽', description: '口语化、带点幽默的点评，内容仍只来自记录' }
]
export const CHAT_SUMMARY_DEFAULT_STYLE: ChatSummaryStyle = 'digest'
/** Characters of 自定义要求 one summary carries. */
export const CHAT_SUMMARY_MAX_INSTRUCTIONS = 1000

/** The user's lasting choice: the style 生成总结 starts with, and 自定义要求 added to every summary. */
export type ChatSummaryPreferences = { style: ChatSummaryStyle; instructions: string }
export const CHAT_SUMMARY_DEFAULT_PREFERENCES: ChatSummaryPreferences = { style: CHAT_SUMMARY_DEFAULT_STYLE, instructions: '' }

export const isChatSummaryStyle = (value: unknown): value is ChatSummaryStyle => CHAT_SUMMARY_STYLES.some(style => style.id === value)

export type ChatSummaryState = 'running' | 'completed' | 'failed' | 'skipped'

export type ChatSummaryRecord = {
  id: string
  accountId: string
  conversationId: string
  conversationName: string
  group: boolean
  /** "今天（2026-10-16）", "最近 4 小时", …: what the user picked. */
  periodLabel: string
  startUnixMs: number
  endUnixMs: number
  state: ChatSummaryState
  createdAtUnixMs: number
  finishedAtUnixMs?: number
  /** Messages read in the range, and the ones with text the model was given. */
  messageCount: number
  readableCount: number
  /** More messages than one summary takes: only the latest were summarized. */
  truncated: boolean
  topics: ChatSummaryTopic[]
  /** One or two sentences on the range as a whole. */
  overview?: string
  /** Fun or warm moments and quotable lines (精华 styles). */
  highlights?: string[]
  /** Absent on records kept before styles: those are 会议纪要. */
  style?: ChatSummaryStyle
  /** Display only: the model the summary was asked of. */
  model?: string
  errorCode?: string
}

export type ChatSummaryStart = {
  accountId: string
  conversationId: string
  conversationName: string
  group: boolean
  periodLabel: string
  startUnixMs: number
  endUnixMs: number
  /** Absent: the saved preference. */
  style?: ChatSummaryStyle
}

/** Fewer readable messages than this are not worth a model turn (WeFlow skips them too). */
export const CHAT_SUMMARY_MIN_MESSAGES = 5
/** Messages one summary reads at most; a longer range keeps the latest. */
export const CHAT_SUMMARY_MAX_MESSAGES = 3000
/** Characters of transcript one summary sends at most. */
export const CHAT_SUMMARY_MAX_TRANSCRIPT_CHARS = 120_000
/** The longest range one summary covers. */
export const CHAT_SUMMARY_MAX_SPAN_MS = 31 * 24 * 60 * 60 * 1000
/** Records kept per conversation; the oldest go first. */
export const CHAT_SUMMARY_MAX_PER_CONVERSATION = 30

export const CHAT_SUMMARY_SCHEMA_ID = 'alpha.chat-summary.topics.v2'

const strings = { type: 'array', items: { type: 'string' } }

/**
 * The reply the model must return, the same for every style. Strict schemas need
 * every property required; counts are capped by the parser, since some providers
 * reject maxItems.
 */
export const CHAT_SUMMARY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['overview', 'topics', 'highlights'],
  properties: {
    overview: { type: 'string' },
    topics: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['emoji', 'title', 'heat', 'time_range', 'participants', 'summary', 'key_points', 'conclusion'],
        properties: {
          emoji: { type: 'string' },
          title: { type: 'string' },
          heat: { type: 'integer' },
          time_range: { type: 'string' },
          participants: strings,
          summary: { type: 'string' },
          key_points: strings,
          conclusion: { type: 'string' }
        }
      }
    },
    highlights: strings
  }
}

const JSON_SHAPE = '{"overview":"整体概述","topics":[{"emoji":"🍜","title":"话题标题","heat":3,"time_range":"14:05-15:30","participants":["参与者A","参与者B"],"summary":"讨论经过","key_points":["值得记住的具体信息"],"conclusion":"点评或结论"}],"highlights":["有趣或暖心的瞬间"]}'

/**
 * The system prompt for one style. Every style fills the same JSON (fields a style
 * does not use stay empty), so 自定义要求 can change the voice but never the shape.
 */
export function chatSummarySystemPrompt(group: boolean, style: ChatSummaryStyle = CHAT_SUMMARY_DEFAULT_STYLE, instructions = ''): string {
  const chat = group ? '群聊' : '聊天'
  const speakers = group ? '记录里的发言人显示名' : '发言人（“我”或对方名字）'
  const lines = style === 'minutes' ? [
    `你是${chat}会议纪要式总结助手，只根据用户提供的聊天记录总结，不编造记录里没有的信息。`,
    '要求：',
    '1. 只输出符合给定 JSON 结构的内容，不要 Markdown，不要解释。',
    '2. 按话题分类总结，每个话题写参与者、关键/矛盾点、结论；相近的内容合并成一个话题，闲聊寒暄可以略去。',
    `3. participants 写${speakers}，不确定时写已有发言人。`,
    '4. key_points 必须来自聊天记录，具体到事实、分歧、约定或待办，避免泛泛而谈。',
    '5. conclusion 要短、具体；没有结论时写“暂无明确结论”。',
    '6. 话题按重要程度排序，最多 20 个。',
    '7. overview 用一句话概括这段时间主要在谈什么；time_range 写话题的起止时间（HH:MM-HH:MM）；emoji、summary 留空字符串，heat 写 0，highlights 给空数组。'
  ] : [
    style === 'casual'
      ? `你是一个嘴碎又靠谱的老群友，帮没看${chat}的人用轻松、口语化、带点幽默的语气讲清楚这段时间聊了什么。可以调侃，但不刻薄、不人身攻击；所有内容只来自聊天记录，绝不编造。`
      : `你是中文${chat}精华总结助手，像一个会讲故事的群友，把这段时间的聊天讲给没看${chat}的人听：自然、具体、有画面感，读起来像人写的而不是表格。所有内容只来自聊天记录，绝不编造。`,
    '要求：',
    '1. 只输出符合给定 JSON 结构的内容，不要 Markdown，不要解释。',
    `2. overview：一到两句话说清这段时间${chat}的整体氛围和主线（热闹还是冷清、大家主要在忙什么），不要写“本次总结如下”之类的套话。`,
    '3. topics：把相近内容合并成话题，纯寒暄、表情和无意义刷屏略去；按热度从高到低排列，最多 10 个。',
    '   - emoji：一个贴合话题的 emoji。',
    '   - title：15 字以内、具体又吸引人的标题，像新闻小标题，不要写成“关于××的讨论”。',
    '   - heat：1–5 的整数，综合讨论时长、参与人数和互动多少。',
    '   - time_range：讨论的起止时间，格式 HH:MM-HH:MM；记录带日期时写 MM-DD HH:MM-MM-DD HH:MM。',
    `   - participants：主要发言人 1–5 个，写${speakers}，去重。`,
    '   - summary：60–200 字，用叙述句讲清经过：谁提出了什么、大家怎么接的、有什么分歧、转折或结果；保留关键的原话、数字和细节。',
    '   - key_points：0–4 条值得记住的具体信息（时间地点、链接标题、价格数字、约定、待办），没有就给空数组，不要凑数。',
    style === 'casual'
      ? '   - conclusion：一句 15–40 字的犀利点评或吐槽。'
      : '   - conclusion：一句 15–40 字的点评或结果，可以俏皮一点；没有结果就点评讨论本身。',
    '4. highlights：0–3 条有趣、暖心或金句瞬间，写成“某某：原话”或一句简述；没有就给空数组。',
    '5. 避免“大家进行了热烈讨论”“展开了深入交流”这类空话；敏感或有争议的话题用中立的语言描述，不站队。'
  ]
  const extra = instructions.trim().slice(0, CHAT_SUMMARY_MAX_INSTRUCTIONS)
  return [
    ...lines,
    ...(extra ? ['', '用户的补充要求（在不改变 JSON 结构、不编造内容的前提下遵守）：', extra] : []),
    '',
    'JSON 输出格式：',
    JSON_SHAPE
  ].join('\n')
}

export function chatSummaryPrompt(input: { name: string; group: boolean; periodLabel: string; count: number; truncated: boolean; transcript: string }): string {
  return [
    `${input.group ? '群聊' : '聊天对象'}：${input.name}`,
    `总结时段：${input.periodLabel}`,
    `消息数量：${input.count}${input.truncated ? '（消息过多，只附上了最近的部分）' : ''}`,
    '',
    '聊天记录：',
    input.transcript,
    '',
    '请按要求输出 JSON。'
  ].join('\n')
}

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const list = (value: unknown, maxItems: number, max: number) => Array.isArray(value) ? value.map(item => clean(item, max)).filter(Boolean).slice(0, maxItems) : []

export type ChatSummaryReply = { overview: string; topics: ChatSummaryTopic[]; highlights: string[] }

/**
 * The reply's overview, topics and highlights. Strict structured output usually
 * holds, but a provider without json_schema support may wrap the JSON in a code
 * fence or prose; the outermost object is taken. Topic fields a style leaves empty
 * are dropped. Throws when no topic list can be read.
 */
export function parseChatSummaryReply(text: string): ChatSummaryReply {
  const start = text.indexOf('{'); const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('CHAT_SUMMARY_REPLY_INVALID')
  let value: unknown
  try { value = JSON.parse(text.slice(start, end + 1)) } catch { throw new Error('CHAT_SUMMARY_REPLY_INVALID') }
  const reply = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  if (!reply || !Array.isArray(reply.topics)) throw new Error('CHAT_SUMMARY_REPLY_INVALID')
  const topics = reply.topics.slice(0, 20).flatMap((topic): ChatSummaryTopic[] => {
    if (!topic || typeof topic !== 'object') return []
    const row = topic as Record<string, unknown>
    const title = clean(row.title, 200)
    if (!title) return []
    const parsed: ChatSummaryTopic = { title, participants: list(row.participants, 30, 80), keyPoints: list(row.key_points ?? row.keyPoints, 12, 600), conclusion: clean(row.conclusion, 600) }
    const emoji = clean(row.emoji, 16); const timeRange = clean(row.time_range ?? row.timeRange, 40); const summary = clean(row.summary, 1200)
    const heat = typeof row.heat === 'number' && Number.isFinite(row.heat) ? Math.min(5, Math.max(0, Math.round(row.heat))) : 0
    if (emoji) parsed.emoji = emoji
    if (heat) parsed.heat = heat
    if (timeRange) parsed.timeRange = timeRange
    if (summary) parsed.summary = summary
    return [parsed]
  })
  return { overview: clean(reply.overview, 600), topics, highlights: list(reply.highlights, 5, 300) }
}

/** The summary as plain text, for 复制 and for handing to the AI 助手. */
export function chatSummaryText(record: Pick<ChatSummaryRecord, 'conversationName' | 'group' | 'periodLabel' | 'topics'> & Partial<Pick<ChatSummaryRecord, 'overview' | 'highlights' | 'style'>>): string {
  const minutes = (record.style ?? 'minutes') === 'minutes'
  const lines = [`${record.conversationName} ${record.periodLabel}的${record.group ? '群聊' : '聊天'}总结`]
  if (record.overview) lines.push('', record.overview)
  record.topics.forEach((topic, index) => {
    const heat = topic.heat ? ` ${'🔥'.repeat(topic.heat)}` : ''
    lines.push('', `${index + 1}. ${topic.emoji ? `${topic.emoji} ` : ''}${topic.title}${heat}`)
    if (topic.timeRange && !minutes) lines.push(`时间：${topic.timeRange}`)
    lines.push(`参与者：${topic.participants.length ? topic.participants.join('、') : '未明确'}`)
    if (topic.summary) lines.push(topic.summary)
    if (minutes || topic.keyPoints.length) lines.push(`${minutes ? '关键/矛盾点' : '要点'}：${topic.keyPoints.length ? topic.keyPoints.join('；') : '无'}`)
    lines.push(`${minutes ? '结论' : '点评'}：${topic.conclusion || '暂无明确结论'}`)
  })
  if (record.highlights?.length) lines.push('', '有趣瞬间：', ...record.highlights.map(line => `· ${line}`))
  return lines.join('\n')
}
