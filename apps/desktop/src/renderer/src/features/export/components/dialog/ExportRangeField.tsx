import { MotionBlock, Presence } from '../../../../components/ui/motion'
import { useId } from 'react'
import { DateRangePicker } from '../../../../components/ui/date/DateRangePicker'
import { CALENDAR_RANGE_PRESETS } from '../../../../components/ui/date/date-model'
import { EXPORT_RANGE_PRESETS } from '../../export-center-model'
import type { ExportDraft } from '../../hooks/use-export-draft'

/** 时间范围: everything, a recent span up to now, or chosen start and end times. */
export function ExportRangeField({ draft }: { draft: ExportDraft }) {
  const name = useId()
  return <fieldset className="export-dialog-field">
    <legend>时间范围</legend>
    <div className="export-dialog-segments">
      {EXPORT_RANGE_PRESETS.map(preset => <label key={preset.id} className={draft.preset === preset.id ? 'is-selected' : undefined}>
        <input type="radio" name={name} value={preset.id} checked={draft.preset === preset.id} onChange={() => draft.setPreset(preset.id)} />{preset.label}
      </label>)}
    </div>
    <Presence>{draft.preset === 'custom' && <MotionBlock className="export-dialog-range">
      <DateRangePicker label="自定义时间范围" placeholder="选择开始和结束" value={{ start: draft.startLocal, end: draft.endLocal }} presets={CALENDAR_RANGE_PRESETS}
        time={{ precision: 'second', startTime: '00:00:00', endTime: '23:59:59' }} onChange={range => { draft.setStartLocal(range.start); draft.setEndLocal(range.end) }} />
    </MotionBlock>}</Presence>
    <p className="export-dialog-hint">按本机时区，包含起止时刻；最近 N 天从当天零点往前算，截至开始导出时。</p>
  </fieldset>
}
