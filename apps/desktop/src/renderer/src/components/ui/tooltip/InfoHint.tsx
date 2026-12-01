import { useId } from 'react'
import { Info } from 'lucide-react'
import { useTooltip } from './Tooltip'

/** An "i" button that explains a definition; hover or keyboard focus shows it, a click pins it open. */
export function InfoHint({ label, title, children, placement = 'top' }: {
  /** What is being explained; the button is named "{label}的说明". */
  label: string
  /** Optional pill above the text, e.g. "怎么算的". */
  title?: string
  children: string
  placement?: 'top' | 'bottom'
}) {
  const tip = useTooltip({ content: { title, text: children }, placement, maxWidth: 300, pinnable: true })
  const descriptionId = useId()
  return <>
    <button type="button" ref={tip.setTrigger} className="ui-info-hint" aria-label={`${label}的说明`} aria-describedby={descriptionId}
      data-open={tip.shown ? 'true' : undefined} {...tip.handlers}>
      <Info size={15} strokeWidth={1.75} aria-hidden="true" />
    </button>
    <span id={descriptionId} hidden>{children}</span>
    {tip.layer}
  </>
}
