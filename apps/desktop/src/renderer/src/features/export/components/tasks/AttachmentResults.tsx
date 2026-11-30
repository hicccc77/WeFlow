import { ErrorLogExport } from '../../../../components/ErrorLogExport'
import { useEffect, useState } from 'react'
import type { ChatExportManifest } from '../../../../../../shared/chat-export-manifest'
import { PortalWindow } from '../../../../components/window/PortalWindow'

function readError(error: unknown): string {
  const code = error instanceof Error ? error.message : ''
  if (code.includes('APP_LOCK_LOCKED')) return '应用已锁定，请解锁后重新查看附件结果。'
  if (code.includes('RECEIPT_REQUIRED')) return '本次导出的成功回执已失效，请从当前导出结果重新打开。'
  if (/TOO_LARGE|TOO_MANY_ITEMS/.test(code)) return '附件清单超出可读取范围，暂时无法在应用内显示。'
  if (/INVALID|CHANGED|UNSAFE_FILE/.test(code)) return '附件清单已损坏、被更换或格式不受支持，无法确认结果。'
  return '附件清单读取失败。文件可能已移动或删除，请检查导出文件夹后重试。'
}

/** Shared by single and batch results; opening reads only the registered manifest, in a window of its own. */
export function AttachmentResults({ path }: { path: string }) {
  const [opened, setOpened] = useState(0)
  return <>
    <button type="button" onClick={() => setOpened(value => value + 1)}>查看附件结果</button>
    {opened > 0 && <AttachmentResultsWindow key={path} path={path} raise={opened} onClose={() => setOpened(0)} />}
  </>
}

function AttachmentResultsWindow({ path, raise, onClose }: { path: string; raise: number; onClose(): void }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<ChatExportManifest | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setLoading(true); setError(''); setResult(null)
    void window.weflowLite.conversations.readExportManifest(path).then(
      value => { if (active) { setResult(value); setLoading(false) } },
      reason => { if (active) { setError(readError(reason)); setLoading(false) } }
    )
    return () => { active = false }
  }, [path, attempt])
  return <PortalWindow title="附件导出结果" size={{ width: 920, height: 720 }} raise={raise} className="export-attachment-dialog" onClose={onClose}>
    {loading && <p role="status">正在读取附件结果…</p>}
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>重新读取</button> <ErrorLogExport /></div>}
    {result && <>
      <p role="status">已保存 {result.saved} 项 · 未保存 {result.failed} 项{result.unknown > 0 ? ` · ${result.unknown} 处结果待确认` : ''}</p>
      {result.unknown > 0 && <p>存在未展开或无法确认的内容，不能据此认定附件全部保存；未展开内容可能包含多项附件。</p>}
      {!result.items.length ? <p>本次清单没有附件记录。</p> : <div className="export-attachment-table"><table>
        <thead><tr><th scope="col">文件名</th><th scope="col">保存状态</th><th scope="col">说明</th></tr></thead>
        <tbody>{result.items.map((item, index) => <tr key={index}>
          <td>{item.fileName}{item.messageIndex && <small>第 {item.messageIndex} 条消息</small>}</td>
          <td>{item.statusLabel}</td>
          <td>{item.reason || '—'}{item.diagnostic && <details className="export-attachment-diagnostic">
            <summary>诊断代码</summary><code>{item.diagnostic}</code>
          </details>}</td>
        </tr>)}</tbody>
      </table></div>}
      {(result.omitted ?? 0) > 0 && <p className="export-hint">另有 {result.omitted!.toLocaleString('zh-CN')} 项未逐项列出，上面的统计已包含它们；未保存和待确认的项排在最前。</p>}
    </>}
  </PortalWindow>
}
