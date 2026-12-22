import { useCallback, useEffect, useRef, useState } from 'react'
import { Cable, Copy, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { INTEGRATION_CATALOG, type IntegrationCapability, type IntegrationOperation, type IntegrationStatus } from '../../../../shared/integration'
import { useWorkspace } from '../../app/workspace-context'
import './integration.css'

const TASK_LABELS: Record<string, string> = { queued: '排队中', running: '执行中', completed: '已完成', partial: '部分完成', failed: '失败', canceled: '已取消', interrupted: '已中断' }
const ERROR_LABELS: Record<string, string> = {
  PORT_UNAVAILABLE: '端口已被占用，请更换端口后重试。', ACCOUNT_NOT_ACTIVE: '请先切换到应用授权的账号。',
  ACCOUNT_CONTEXT_CHANGED: '账号或运行环境已变化，请重试。', AUTHORIZATION_REVOKED: '授权已撤销或过期。',
  SCOPE_DENIED: '此应用未获准使用这项能力。', CAPABILITY_UNAVAILABLE: '当前数据组件尚不支持这项能力。',
  STORAGE_UNAVAILABLE: '无法读取或保存加密的集成配置，服务已停止。', SYSTEM_ENCRYPTION_UNAVAILABLE: '系统加密不可用，暂时无法保存应用授权。',
  TASK_STILL_STOPPING: '任务仍在停止，请稍后清理。', CANCELLATION_UNCONFIRMED: '底层尚未确认停止，结果文件已保留。',
  APPLICATION_LOCKED: '请先解锁应用。', SERVICE_STOPPED: '服务已停止。', APPLICATION_LIMIT: '应用数量已达上限。',
  INTEGRATION_RUNTIME_REQUIRED: '请更新包含数据集成能力的受保护运行组件。当前组件不能启用集成。'
}
function readable(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error)
  const code = Object.keys(ERROR_LABELS).find(code => value.includes(code))
  return code ? ERROR_LABELS[code] : '操作未完成，请检查输入或稍后重试。'
}
export function IntegrationPage({ active }: { active: boolean }) {
  const workspace = useWorkspace()
  const [status, setStatus] = useState<IntegrationStatus>()
  const [port, setPort] = useState(17870), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false), [name, setName] = useState(''), [days, setDays] = useState(30)
  const [operations, setOperations] = useState<IntegrationOperation[]>(['accounts.list', 'conversations.list', 'messages.list'])
  const [allChats, setAllChats] = useState(false), [chatIds, setChatIds] = useState(''), [from, setFrom] = useState(''), [until, setUntil] = useState('')
  const [chatSearch, setChatSearch] = useState('')
  const [token, setToken] = useState(''), [capabilities, setCapabilities] = useState<IntegrationCapability[] | null>(null)
  const [selectedApp, setSelectedApp] = useState(''), [notice, setNotice] = useState('')
  const alive = useRef(true)
  const refreshing = useRef<Promise<IntegrationStatus> | undefined>(undefined)
  const refresh = useCallback(async () => {
    // Sharing one pending read prevents a slow Engine from accumulating polls.
    const pending = refreshing.current ??= window.weflowLite.integration.status()
    let value: IntegrationStatus
    try { value = await pending } finally { if (refreshing.current === pending) refreshing.current = undefined }
    if (alive.current) { setStatus(value); return value }
  }, [])
  useEffect(() => {
    alive.current = true
    if (!active) { setToken(''); return () => { alive.current = false } }
    void refresh().then(value => { if (value && alive.current) setPort(value.port) }).catch(error => { if (alive.current) setError(readable(error)) })
    const timer = setInterval(() => { void refresh().catch(() => undefined) }, 3000)
    return () => { alive.current = false; clearInterval(timer) }
  }, [refresh, active])
  useEffect(() => { setChatIds(''); setAllChats(false); setToken(''); setCreating(false) }, [workspace.activeAccountId])
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('')
    try { await work(); await refresh() } catch (error) { if (alive.current) setError(readable(error)) }
    finally { if (alive.current) setBusy(false) }
  }
  const create = () => run(async () => {
    const conversationIds = allChats ? null : [...new Set(chatIds.split(/[\n,，]/).map(value => value.trim()).filter(Boolean))]
    if (!name.trim() || !operations.length || !allChats && !conversationIds?.length) { setError('请输入应用名称、选择能力，并指定会话范围。'); return }
    const answer = await window.weflowLite.integration.create({ name: name.trim(), accountId: workspace.activeAccountId,
      conversationIds, operations, expiresAt: Date.now() + days * 86_400_000,
      ...(from ? { startTimeUnixMs: new Date(from).getTime() } : {}), ...(until ? { endTimeUnixMs: new Date(until).getTime() } : {}) })
    if (alive.current) { setToken(answer.token); setCreating(false); setName('') }
  })
  const copy = (value: string) => run(async () => { await navigator.clipboard.writeText(value); setNotice('已复制') })
  const chosen = new Set(chatIds.split(/[\n,，]/).map(value => value.trim()).filter(Boolean))
  const conversations = workspace.remoteConversations.filter(item => item.accountId === workspace.activeAccountId &&
    (!chatSearch || item.name.toLocaleLowerCase().includes(chatSearch.toLocaleLowerCase()) || item.id.includes(chatSearch)))
  return <section className="integration-page" aria-label="数据集成中心">
    <header className="integration-heading"><div><h1><Cable size={24} />数据集成中心</h1><p>让本机应用按授权读取数据、调用工具和导出聊天。</p></div>
      <button disabled={busy} onClick={() => void run(async () => { await refresh() })} aria-label="刷新集成状态"><RefreshCw size={16} /></button></header>
    {error && <p className="integration-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="integration-service integration-card"><div><strong>{status?.baseUrl ? '本机服务运行中' : '本机服务已停止'}</strong>
      <p>{status?.baseUrl ?? '开启后，仅允许本机携带应用凭据访问。'}</p>{status?.errorCode && <p className="integration-error">{ERROR_LABELS[status.errorCode] ?? '服务暂不可用，请重试。'}</p>}</div>
      <label>端口<input type="number" min={1024} max={65535} value={port} disabled={busy || Boolean(status?.baseUrl)} onChange={event => setPort(Number(event.target.value))} /></label>
      <button className="integration-primary" disabled={busy || !status} onClick={() => void run(async () => {
        const next = await window.weflowLite.integration.configure(!status?.baseUrl, port); setStatus(next)
      })}>{status?.baseUrl ? '停止服务' : '开启服务'}</button></div>
    <div className="integration-section-title"><h2>已授权应用</h2><button disabled={busy || !workspace.hasRemoteAccount} onClick={() => { setCreating(true); setToken('') }}><Plus size={16} />添加应用</button></div>
    <p className="integration-muted">授权绑定创建时的账号。调用时需在桌面选中该账号；切换账号会中止正在进行的读取或导出。</p>
    {token && <div className="integration-card integration-secret" role="status"><strong>保存此应用凭据</strong><p>只显示这一次。凭据可访问所授权的数据，请保存在接入应用的安全配置中。</p>
      <div className="integration-copy"><input aria-label="新应用凭据" readOnly type="password" value={token} autoComplete="off" /><button onClick={() => void copy(token)}><Copy size={16} />复制凭据</button><button aria-label="关闭凭据" onClick={() => setToken('')}><X size={16} /></button></div></div>}
    {creating && <form className="integration-card integration-form" onSubmit={event => { event.preventDefault(); void create() }}>
      <div className="integration-section-title"><h3>添加本机应用</h3><button type="button" aria-label="关闭添加应用" onClick={() => setCreating(false)}><X size={16} /></button></div>
      <label>应用名称<input value={name} maxLength={80} onChange={event => setName(event.target.value)} required placeholder="例如：个人知识库" /></label>
      <p>授权账号：{workspace.activeAccountId}</p>
      <fieldset><legend>允许使用的能力</legend>{INTEGRATION_CATALOG.map(item => <label className="integration-check" key={item.operation}>
        <input type="checkbox" checked={operations.includes(item.operation)} onChange={event => setOperations(current => event.target.checked ? [...current, item.operation] : current.filter(op => op !== item.operation))} />{item.title}</label>)}</fieldset>
      <p className="integration-muted">“账号联系人”包含此账号的通讯录，不受下方会话范围限制。消息读取、搜索和导出受会话及时间范围限制。</p>
      <label className="integration-check"><input type="checkbox" checked={allChats} onChange={event => setAllChats(event.target.checked)} />允许此账号的所有会话（包含以后新增的会话）</label>
      {!allChats && <fieldset><legend>选择允许访问的会话（已选 {chosen.size} 个）</legend>
        <label>搜索会话<input type="search" value={chatSearch} onChange={event => setChatSearch(event.target.value)} placeholder="名称或会话 ID" /></label>
        <div className="integration-conversations">{conversations.slice(0, 200).map(item => <label className="integration-check" key={item.id}>
          <input type="checkbox" checked={chosen.has(item.id)} onChange={event => {
            const next = new Set(chosen); if (event.target.checked) next.add(item.id); else next.delete(item.id); setChatIds([...next].join('\n'))
          }} /><span>{item.name}<small>{item.id}</small></span></label>)}</div>
        {conversations.length > 200 && <p className="integration-muted">仅显示前 200 个匹配项，请输入名称缩小范围。</p>}
        {!conversations.length && <p className="integration-muted">尚无匹配会话，可等待会话加载或直接填写 ID。</p>}
        <details><summary>直接填写会话 ID</summary><label>每行一个 ID<textarea value={chatIds} onChange={event => setChatIds(event.target.value)} rows={3} placeholder="空白不会授权全部会话" /></label></details>
      </fieldset>}
      <div className="integration-range"><label>消息起始时间（可选）<input type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} /></label><label>消息截止时间（可选）<input type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} /></label>
        <label>有效期<select value={days} onChange={event => setDays(Number(event.target.value))}><option value={1}>1 天</option><option value={7}>7 天</option><option value={30}>30 天</option><option value={90}>90 天</option></select></label></div>
      <button className="integration-primary" type="submit" disabled={busy}>创建授权</button>
    </form>}
    {!status?.applications.length && !creating && <div className="integration-empty"><ShieldCheck size={30} /><p>尚未授权任何应用</p><span>添加应用后，可按需启用 HTTP 或 MCP 接入。</span></div>}
    {status?.applications.map(application => <article className="integration-card integration-application" key={application.id}>
      <div><h3>{application.name}</h3><p>{application.revokedAt ? '已撤销' : application.expiresAt <= Date.now() ? '已过期' : `有效至 ${new Date(application.expiresAt).toLocaleString()}`}</p>
        <p>{application.conversationIds === null ? '全部会话' : `${application.conversationIds.length} 个会话`} · {application.operations.length} 项能力</p></div>
      <button disabled={busy} onClick={() => void run(async () => { setSelectedApp(application.name); setCapabilities(await window.weflowLite.integration.capabilities(application.id)) })}>能力目录</button>
      {!application.revokedAt && <button disabled={busy} className="integration-danger" onClick={() => void run(async () => { await window.weflowLite.integration.revoke(application.id); setToken(''); setCapabilities(null); setNotice('授权已撤销，新的调用和结果读取已被拒绝。') })}>撤销授权</button>}
    </article>)}
    {capabilities && <div className="integration-card"><div className="integration-section-title"><h3>{selectedApp} · 能力目录</h3><button aria-label="关闭能力目录" onClick={() => setCapabilities(null)}><X size={16} /></button></div>
      {capabilities.map(item => <div key={item.operation} className="integration-capability"><span>{item.title}<small>{item.operation}</small></span><span>{item.available ? '可用' : ERROR_LABELS[item.reason ?? ''] ?? '暂不可用'}</span></div>)}</div>}
    <details className="integration-card"><summary>接入说明与请求示例</summary><p>HTTP：{status?.baseUrl ?? `http://127.0.0.1:${port}`}/v1/capabilities</p><p>MCP：{status?.baseUrl ?? `http://127.0.0.1:${port}`}/mcp（Streamable HTTP）</p>
      <p>两种接入均使用请求头 Authorization: Bearer &lt;应用凭据&gt;。凭据不放在 URL 中。MCP 客户端完成初始化后即可发现已授权且当前可用的工具。</p>
      <pre>{`POST /v1/tasks\n{\n  "operation": "messages.list",\n  "input": { "conversationId": "会话 ID", "limit": 50 },\n  "idempotencyKey": "first-sync-page-1"\n}`}</pre>
      <p>用返回的 id 查询 GET /v1/tasks/&#123;id&#125;，完成后读取 /result。取消使用 POST /cancel。任务总数达到 100 时提交会返回 TASK_HISTORY_FULL，读完结果后用 DELETE /v1/tasks/&#123;id&#125; 清理。导出操作名为 exports.start，参数包括 conversationIds、format 和 media；导出结果返回文件列表，通过 /files/&#123;文件 id&#125; 下载。</p>
      <p>相同幂等键复用同一个任务。任务结果在重启后保留；重启时未完成的任务标为中断，不自动重复导出。撤销授权会拒绝继续访问，已下载到其他应用的数据无法收回。</p></details>
    <div className="integration-section-title"><h2>后台任务</h2><span className="integration-muted">最多保留 100 个任务，清理会删除其导出文件与幂等记录</span></div>
    {!status?.tasks.length && <p className="integration-muted">接入应用创建的查询与导出任务会显示在这里。</p>}
    {status?.tasks.map(task => <article className="integration-card integration-task" key={task.id}><div><strong>{status.applications.find(app => app.id === task.applicationId)?.name} · {INTEGRATION_CATALOG.find(item => item.operation === task.operation)?.title}</strong>
      <p>{TASK_LABELS[task.state]}{task.progress ? ` · ${task.progress.messages} 条消息 · 媒体 ${task.progress.mediaSaved} 个，失败 ${task.progress.mediaFailed} 个` : ''}</p>
      {task.errorCode && <p className="integration-error">{ERROR_LABELS[task.errorCode] ?? task.errorCode}</p>}</div>
      {['queued', 'running'].includes(task.state) ? <button disabled={busy} onClick={() => void run(() => window.weflowLite.integration.cancelTask(task.id))}>取消</button>
        : <button disabled={busy} onClick={() => void run(() => window.weflowLite.integration.deleteTask(task.id))}>清理结果</button>}</article>)}
  </section>
}
