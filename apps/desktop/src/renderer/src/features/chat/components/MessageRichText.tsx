import { Fragment, type ReactNode } from 'react'
import { messageTextSegments } from '../wechat-emojis'
import { Tooltip } from '../../../components/ui/tooltip/Tooltip'
import '../styles/message-rich-content.css'
import type { MessageTextAnnotation } from '../message-text-annotation'

/** Local built-in emoji only; message strings never become HTML or remote image URLs. */
export function MessageRichText({ text, annotations = [] }: { text: string; annotations?: readonly MessageTextAnnotation[] }) {
  const ranges = annotations.filter(range => range.start >= 0 && range.end > range.start && range.end <= text.length)
  const boundaries = (offset: number) => ranges.flatMap((range, index) => [
    ...(range.start === offset && range.startLabel ? [<Tooltip key={`start-${index}`} content="本轮提供给模型的文字从此处开始" describe={false}><span className="message-text-boundary" data-boundary="start" aria-label={range.startLabel}>{range.startLabel}</span></Tooltip>] : []),
    ...(range.end === offset && range.endLabel ? [<Tooltip key={`end-${index}`} content="本轮提供给模型的文字到此处结束" describe={false}><span className="message-text-boundary" data-boundary="end" aria-label={range.endLabel}>{range.endLabel}</span></Tooltip>] : []),
  ])
  const wrap = (node: ReactNode, start: number, end: number) => {
    const active = ranges.filter(range => range.start < end && range.end > start)
    return active.length ? <mark className={`message-text-range ${active.map(range => `is-${range.kind}`).join(' ')}`} data-text-start={start} data-text-end={end}>{node}</mark> : node
  }
  return <>{messageTextSegments(text).map(part => {
    const start = part.offset, end = start + part.text.length
    if (part.kind === 'text') {
      const cuts = [...new Set([start, end, ...ranges.flatMap(range => [range.start, range.end]).filter(at => at > start && at < end)])].sort((a, b) => a - b)
      return <Fragment key={start}>{cuts.slice(0, -1).map((at, i) => <Fragment key={at}>{boundaries(at)}{wrap(part.text.slice(at - start, cuts[i + 1]! - start), at, cuts[i + 1]!)}</Fragment>)}</Fragment>
    }
    return <Fragment key={start}>{boundaries(start)}{wrap(<Tooltip content={part.text} describe={false}>
      <img className="message-text-emoji" src={part.src} alt={part.text} draggable={false} />
    </Tooltip>, start, end)}{ranges.flatMap(range => [range.start, range.end]).filter(at => at > start && at < end).map(at => <Fragment key={at}>{boundaries(at)}</Fragment>)}</Fragment>
  })}{boundaries(text.length)}</>
}
