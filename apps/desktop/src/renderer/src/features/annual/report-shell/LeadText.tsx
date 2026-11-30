import { Fragment } from 'react'
import { splitLeadNumbers } from './lead-text'

/** One lead paragraph with its counts emphasised (`.report-num`). */
export function LeadText({ text }: { text: string }) {
  return <p>
    {splitLeadNumbers(text).map((segment, index) => segment.number
      ? <span key={index} className="report-num">{segment.text}</span>
      : <Fragment key={index}>{segment.text}</Fragment>)}
  </p>
}
