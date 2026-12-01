import { useRef, type KeyboardEvent } from 'react'
import { nextRovingIndex } from '../../../components/ui/roving'
import { Select, type SelectOption } from '../../../components/ui/select/Select'
import { useRovingTabStop } from '../../../components/ui/use-roving'
import { formatCompact } from '../report-shell/report-format'
import { parsePeriod, periodCount, periodLabel, periodValue, type ReportPeriod, type YearCounts } from '../report-period'

/** Chips shown before the older years fold into 更早. */
const VISIBLE_YEARS = 5

/** The chip's second line: the period's messages, "年" while the counts are not known. */
const countLine = (period: ReportPeriod, counts: YearCounts) => {
  const count = periodCount(period, counts)
  return count !== undefined ? `${formatCompact(count)} 条` : period === 'all' ? '' : '年'
}

/**
 * The home cards' period choice, like a printed ribbon: 全部时间 and the five newest years
 * as chips with their message counts, then 更早 ▾ for the rest. One roving tab stop:
 * ←/→ move between chips, Home/End jump to the ends, Enter/Space choose. The stop follows
 * focus, so Tab and Shift+Tab leave the ribbon from wherever arrowing stopped.
 */
export function YearRibbon({ label, years, counts, value, onChange }: {
  label: string
  years: readonly number[]
  counts: YearCounts
  value: ReportPeriod
  onChange(period: ReportPeriod): void
}) {
  const group = useRef<HTMLDivElement>(null)
  const chips: ReportPeriod[] = ['all', ...years.slice(0, VISIBLE_YEARS)]
  const older = years.slice(VISIBLE_YEARS)
  const olderChosen = value !== 'all' && older.includes(value)
  const options: SelectOption<string>[] = older.map(year => {
    const count = counts.byYear.get(year)
    return { value: periodValue(year), label: periodLabel(year), meta: count !== undefined ? `${formatCompact(count)} 条` : undefined }
  })
  const chosenChip = chips.indexOf(value)
  const { tabStop, focusProps } = useRovingTabStop(olderChosen ? chips.length : chosenChip >= 0 ? chosenChip : 0, chips.length + (older.length > 0 ? 1 : 0))
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // An open 更早 menu, or a closed one opening on Home/End, has handled the key already.
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    const controls = [...(group.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const current = controls.findIndex(control => control === event.target)
    if (current < 0) return
    const next = nextRovingIndex(event.key, current, controls.length)
    if (next === null) return
    event.preventDefault()
    controls[next]?.focus()
  }
  return <div ref={group} className="annual-ribbon" role="group" aria-label={label} onKeyDown={onKeyDown} {...focusProps}>
    {chips.map((choice, index) => <button key={choice} type="button" className="annual-ribbon-chip" aria-pressed={choice === value}
      aria-label={[periodLabel(choice), countLine(choice, counts)].filter(part => part && part !== '年').join('，')}
      data-all={choice === 'all' ? 'true' : undefined} tabIndex={index === tabStop ? 0 : -1} onClick={() => onChange(choice)}>
      <span className="annual-ribbon-top">{choice === 'all' ? '全部时间' : choice}</span>
      <span className="annual-ribbon-count">{countLine(choice, counts)}</span>
    </button>)}
    {older.length > 0 && <Select variant="bare" className="annual-ribbon-more" label="更早的年份" placeholder="更早" options={options}
      value={olderChosen ? periodValue(value) : null} pressed={olderChosen} placement="bottom-end" tabIndex={tabStop === chips.length ? 0 : -1}
      onChange={next => onChange(parsePeriod(next))}
      renderValue={selected => <span className="annual-ribbon-more-value">
        <span className="annual-ribbon-top">{selected ? parsePeriod(selected.value) : '更早'}</span>
        <span className="annual-ribbon-count">{selected ? countLine(parsePeriod(selected.value), counts) : `${older.length} 个年份`}</span>
      </span>} />}
  </div>
}
