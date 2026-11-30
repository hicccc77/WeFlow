import { ErrorLogExport } from './ErrorLogExport'
import { Component, type ReactNode } from 'react'
import { EmptyState } from './ui/empty-state'
import './page-load-boundary.css'
import { pageResourceUnavailable, retryPageLoad } from './page-load-error'
import { reportRendererFailure } from '../runtime-diagnostics'

/** Keep the workspace available if a deferred page cannot load or render. */
export class PageLoadBoundary extends Component<{ children: ReactNode; title: string; onRetry?: () => void }, { failed: boolean; error?: unknown }> {
  state: { failed: boolean; error?: unknown } = { failed: false }
  static getDerivedStateFromError(error: unknown) { return { failed: true, error } }
  componentDidCatch(){reportRendererFailure()}
  render() {
    if (!this.state.failed) return this.props.children
    return <div className="page-load-failure" role="alert">
      <EmptyState title={this.props.title} description={pageResourceUnavailable(this.state.error) ? '页面资源已更新或暂不可用，请重新载入页面。未发送的草稿可能丢失。' : '请重试打开当前页面。'} action={
        <button className="page-load-retry" type="button" onClick={() => retryPageLoad(this.state.error, this.props.onRetry ?? (() => this.setState({ failed: false, error: undefined })), () => window.location.reload())}>{pageResourceUnavailable(this.state.error) ? '重新载入页面' : '重试'}</button>
      } />
     <ErrorLogExport /></div>
  }
}
