import type { TooltipContent } from './tooltip-content'

export type { TooltipContent, TooltipRow, TooltipSwatch } from './tooltip-content'

/** Title pill, label · leader · value rows, then free text. The surrounding layer adds the arrow. */
export function TooltipBody({ title, rows, text }: TooltipContent) {
  return <>
    {title && <span className="ui-tooltip-title">{title}</span>}
    {rows && rows.length > 0 && <div className="ui-tooltip-rows">
      {rows.map((row, index) => <div className="ui-tooltip-row" key={`${index}-${row.label}`}>
        <span className="ui-tooltip-key">{row.swatch && <i className="ui-tooltip-swatch" data-swatch={row.swatch} />}{row.label}</span>
        <span className="ui-tooltip-leader" />
        <span className="ui-tooltip-value">{row.value}</span>
      </div>)}
    </div>}
    {text && <p className="ui-tooltip-text">{text}</p>}
  </>
}
