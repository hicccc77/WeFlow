import { useId, useRef, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { PopoverLayer } from '../../../components/ui/overlay/PopoverLayer'
import { REPORT_NAME_OPTIONS, updateReportNamePreference, useReportNamePreference } from '../annual-preferences'

/** Shared by the annual home, friend picker and reports. */
export function AnnualSettings({ className = 'analytics-button' }: { className?: string }) {
  const preference = useReportNamePreference()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  return <>
    <button ref={trigger} type="button" className={className} aria-label="好友名称显示设置" aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <Settings2 size={15} aria-hidden="true" />设置
    </button>
    <PopoverLayer open={open} anchor={trigger} id={id} label="好友名称显示设置" className="annual-settings"
      onDismiss={reason => { setOpen(false); if (reason === 'escape') trigger.current?.focus() }}>
      <fieldset className="annual-settings-names">
        <legend>好友名称显示</legend>
        {REPORT_NAME_OPTIONS.map(option => <label key={option.value}>
          <input type="radio" name={id} value={option.value} checked={preference === option.value} autoFocus={preference === option.value}
            onChange={() => updateReportNamePreference(option.value)} />
          <span>{option.label}</span>
        </label>)}
      </fieldset>
      <p>用于导出中心、年度报告、双人报告及导出图片。未读取到昵称时显示微信 ID。</p>
    </PopoverLayer>
  </>
}
