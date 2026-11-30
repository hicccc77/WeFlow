import { ErrorLogExport } from './ErrorLogExport'
import { Component, type ReactNode } from 'react'
import { reportRendererFailure } from '../runtime-diagnostics'

/** A failed page must leave a recoverable screen instead of an empty window. */
export class ApplicationErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error('界面初始化失败') }
  }

  componentDidCatch() {
    reportRendererFailure()
    try {
      void window.weflowLite?.system?.rendererReady?.().catch(() => undefined)
    } catch { /* A missing preload must not remove the recovery screen too. */ }
  }

  render() {
    if (!this.state.error) return this.props.children
    return <main className="application-error" role="alert">
      <div>
        <h1>界面加载失败</h1>
        <p>{this.state.error.message==='APP_BRIDGE_UNAVAILABLE'?'应用连接未能建立，请完整关闭后重新打开。也可在日志与反馈区导出排查记录。':'可以重新加载界面；若仍然失败，请查看错误详情。'}</p>
        <button type="button" onClick={() => window.location.reload()}>重新加载</button>
        <details><summary>错误详情</summary><pre>{this.state.error.message.slice(0, 1000)}</pre></details>
        <ErrorLogExport error={this.state.error}/>
      </div>
    </main>
  }
}
