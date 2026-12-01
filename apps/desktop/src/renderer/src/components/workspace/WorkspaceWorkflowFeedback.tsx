import { workspaceWorkflowError } from '../../workspace-export-ux'
import { ErrorLogExport } from '../ErrorLogExport'
import './workspace-data-export.css'

export function WorkspaceWorkflowFeedback({ error, action = 'query' }: { error: string; action?: 'query' | 'export' | 'plan' }) {
  if (!error) return null
  const message = workspaceWorkflowError(error, action)
  return <div className="workspace-workflow-feedback" role="alert">
    <p>{message}</p>
    <ErrorLogExport error={error}/>
    {message !== error && <details><summary>查看问题详情</summary><pre>{error}</pre></details>}
  </div>
}
