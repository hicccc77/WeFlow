import { Fragment, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { SettingsDisclosure } from './SettingsDisclosure'
import { ErrorLogExport } from '../../../components/ErrorLogExport'
import './settings-ui.css'

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger'

const ICONS = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert } as const

/**
 * One sentence of feedback with an optional action. A stable error code, never raw IPC
 * text, can be revealed behind 错误代码; it mounts only when opened. Further labelled
 * codes (`details`) make it one 技术详情 list instead.
 */
export function SettingsNotice({ tone = 'info', title, children, action, code, details }: {
  tone?: NoticeTone
  title?: string
  children?: ReactNode
  action?: ReactNode
  code?: string
  details?: ReadonlyArray<readonly [label: string, value: string]>
}) {
  const Icon = ICONS[tone]
  return <div className="st-notice" data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>
    <Icon size={16} aria-hidden="true" />
    <div className="st-notice-body">
      {title && <strong>{title}</strong>}
      {children && <p>{children}</p>}
      {details?.length
        ? <SettingsDisclosure label="技术详情">{() => <dl className="st-kv">
          {code && <><dt>错误代码</dt><dd className="st-mono">{code}</dd></>}
          {details.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd className="st-mono">{value}</dd></Fragment>)}
        </dl>}</SettingsDisclosure>
        : code && <SettingsDisclosure label="错误代码">{() => <code className="st-code">{code}</code>}</SettingsDisclosure>}
      {tone==='danger'&&<ErrorLogExport error={code}/>}
    </div>
    {action && <div className="st-notice-action">{action}</div>}
  </div>
}
