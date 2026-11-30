import type { ReportFirstChat } from '../../../../../../shared/aggregate-analysis'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { dateLabel, unixDateTimeLabel } from '../../report-shell/report-format'
import { bubbleSide, firstChatLead } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** 故事的开始: the very first messages, and in a year report also that year's first conversation. */
export function FirstChatChapter({ report, index, name }: DualChapterProps) {
  const first = report.firstChat
  const range = report.rangeFirstChat
  return <Chapter id="first-chat" index={index} title={dualChapterTitle('first-chat')} accent="time" question="你们是从哪天开始聊天的？"
    hint="你们全部聊天记录里最早的消息，最多显示 3 条；图片等非文字消息显示为类型。"
    headline={first && <Figure size="large" value={dateLabel(first.date)} label="第一条消息" />}
    lead={first ? <LeadText text={firstChatLead(first, name)} /> : <Missing>没有读取到你们的第一条消息。</Missing>}>
    {first && <Conversation chat={first} name={name} offsetMinutes={report.utcOffsetMinutes} />}
    {range && report.year !== null && <div className="report-first-chat-range">
      <h3>{report.year} 年的第一段对话</h3>
      <p className="report-first-chat-date">{dateLabel(range.date)}</p>
      <Conversation chat={range} name={name} offsetMinutes={report.utcOffsetMinutes} />
    </div>}
  </Chapter>
}

/** Up to three bubbles: me on the right, the friend on the left, an unknown sender dashed. */
function Conversation({ chat, name, offsetMinutes }: { chat: ReportFirstChat; name: string; offsetMinutes: number }) {
  return <ol className="report-bubbles">
    {chat.messages.map((message, index) => {
      const side = bubbleSide(message.direction)
      return <li key={`${message.sentAtUnixMs}-${index}`} data-side={side}>
        <span className="report-bubble-meta">{side === 'mine' ? '我' : side === 'peer' ? name : '未知'} · {unixDateTimeLabel(message.sentAtUnixMs, offsetMinutes)}</span>
        <span className="report-bubble">{message.text || '（空消息）'}</span>
      </li>
    })}
  </ol>
}
