import { useId, useRef, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { PopoverLayer } from '../../../components/ui/overlay/PopoverLayer'
import { updateReportNamePreference, useReportNamePreference } from '../annual-preferences'

/** Shared by the year-selection home and the friend picker, outside the reports. */
export function AnnualSettings() {
  const preference = useReportNamePreference()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  return <>
    <button ref={trigger} type="button" className="analytics-button" aria-label="年度报告设置" aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <Settings2 size={15} aria-hidden="true" />设置
    </button>
    <PopoverLayer open={open} anchor={trigger} id={id} label="年度报告设置" className="annual-settings"
      onDismiss={reason => { setOpen(false); if (reason === 'escape') trigger.current?.focus() }}>
      <fieldset className="annual-settings-names">
        <legend>好友名称</legend>
        <label>
          <input type="radio" name={id} value="remark" checked={preference === 'remark'} autoFocus={preference === 'remark'}
            onChange={() => updateReportNamePreference('remark')} />
          <span>备注名</span>
        </label>
        <label>
          <input type="radio" name={id} value="nickname" checked={preference === 'nickname'} autoFocus={preference === 'nickname'}
            onChange={() => updateReportNamePreference('nickname')} />
          <span>微信昵称</span>
        </label>
      </fieldset>
      <p>用于年度报告、双人报告及导出图片。未读取到昵称时显示微信 ID。</p>
    </PopoverLayer>
  </>
}
