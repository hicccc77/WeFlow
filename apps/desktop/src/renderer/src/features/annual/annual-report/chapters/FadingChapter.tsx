import { ArrowRight } from 'lucide-react'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { dateSpanLabel, formatNumber, withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { fadingLead, fadingThreshold } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** A half's bar on the pair's shared scale; a non-zero count stays visible. */
const halfWidth = (value: number, max: number) => max > 0 && value > 0 ? Math.max(1, Math.round(value / max * 1000) / 10) : 0

/** 渐渐少聊的人: the earlier and the later half of the period side by side, in gentle words. */
export function FadingChapter({ accountId, report, index }: AnnualChapterProps) {
  const friend = report.fadingFriend
  const max = friend ? Math.max(friend.earlyMessages, friend.lateMessages) : 0
  return <Chapter id="fading" index={index} title={annualChapterTitle('fading')} accent="people" question="有没有渐渐少聊的人？"
    hint={`把这段时间从中间分成前后两段（不足 60 天时不比较）；前段至少 ${withUnit(fadingThreshold(report), '条')}、并且超过后段 5 倍的好友里，取前段消息最多的一位。`}
    headline={friend && <ReportPerson accountId={accountId} username={friend.conversationId} reportedName={friend.displayName} size="xl" />}
    lead={friend
      ? <WithPersonName accountId={accountId} username={friend.conversationId} reportedName={friend.displayName}>{name => <LeadText text={fadingLead(name, friend)} />}</WithPersonName>
      : <Missing>没有发现前后两段聊天数相差很大的好友。</Missing>}>
    {friend && <div className="report-fading-pair" role="group" aria-label="前后两段的消息数">
      <div className="report-fading-half" data-half="early">
        <span className="report-fading-kicker">前段</span>
        <Figure size="figure" value={formatNumber(friend.earlyMessages)} unit="条" />
        <span className="report-fading-track" aria-hidden="true"><span style={{ width: `${halfWidth(friend.earlyMessages, max)}%` }} /></span>
        <small>{dateSpanLabel(friend.earlyStart, friend.earlyEnd)}</small>
      </div>
      <ArrowRight className="report-fading-arrow" size={20} aria-hidden="true" />
      <div className="report-fading-half" data-half="late">
        <span className="report-fading-kicker">后段</span>
        <Figure size="figure" value={formatNumber(friend.lateMessages)} unit="条" />
        <span className="report-fading-track" aria-hidden="true"><span style={{ width: `${halfWidth(friend.lateMessages, max)}%` }} /></span>
        <small>{dateSpanLabel(friend.lateStart, friend.lateEnd)}</small>
      </div>
    </div>}
  </Chapter>
}
