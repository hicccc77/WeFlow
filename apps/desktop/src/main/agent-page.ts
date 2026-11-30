import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/bridge'
import { AgentAccountHistory } from './agent-account-history'
import { openAgentAccountBackend } from './agent-account-backend'
import { writeAgentAttachmentCopy } from './agent-attachment-open'
import { AgentAttachmentStore } from './agent-attachments'
import { createAgentAuthBrowser } from './agent-auth-browser'
import { AgentBranchStore, withAgentBranches } from './agent-chat-branches'
import { AgentChatClient } from './agent-chat-client'
import { RemoteChatGptAccounts } from './agent-chatgpt-accounts-port'
import { runAgentDocument } from './agent-document'
import { AgentHistoryCache } from './agent-history-cache'
import { readArchivedAgentEvents, readArchivedAgentRun, readArchivedAgentSource, readArchivedAgentWorkNotes } from './agent-history-events'
import { prepareAgentImage } from './agent-images'
import { AgentMemoryClient } from './agent-memory-client'
import { AgentMemoryRunner } from './agent-memory-run'
import { renderAgentPdf } from './agent-pdf'
import { AgentProductClient } from './agent-product-client'
import { closeAgentSecurity } from './agent-security-service'
import { AgentSettingsService } from './agent-settings'
import { AgentTaskClient } from './agent-task-client'
import { AgentThreadStore } from './agent-threads'
import { putAgentToolPolicy } from './agent-tool-policy-sync'
import { AgentUserMemory } from './agent-user-memory'
import { registerAgentWorkbenchIpc } from './agent-workbench-ipc'
import { aiStudioRuntimeRoots } from './agent-aistudio-runtime-build'
import { DesktopEngineBridge } from './desktop-engine-bridge'
import type { EngineClient } from './engine-client'
import { createProxySessionConfigurator, NetworkProxyService } from './network-proxy'
import { PersonaGatewayService } from './persona-gateway'
import { verifyAgentResources } from './agent-runtime-resources'

export async function registerAgentPage(options: {
  engine: EngineClient
  guard(event?: IpcMainInvokeEvent): Promise<void>
  dialogParent(event: IpcMainInvokeEvent): BrowserWindow | undefined
  notifySettings(): void
  diagnostics(code: string, detail: string): void
}) {
  const { engine, guard } = options
  const userData = app.getPath('userData')
  const resourceRoot = app.isPackaged ? join(process.resourcesPath, 'agent') : join(app.getAppPath(), 'resources', 'agent')
  const bridge = new DesktopEngineBridge((frame, signal) => engine.dispatchAgentFrame(frame, signal), guard, undefined, {
    voice: async () => null,
    pdf: renderAgentPdf,
    document: runAgentDocument
  })
  const aiNetwork = session.fromPartition('weflow-lite-ai-network')
  const configureProxy = createProxySessionConfigurator()
  const systemProxy = session.fromPartition('weflow-lite-system-proxy')
  await systemProxy.setProxy({ mode: 'system' })
  const proxy = new NetworkProxyService(join(userData, 'agent-settings', 'network-proxy-v1.json'), {
    resolveSystemProxy: url => systemProxy.resolveProxy(url),
    applySession: value => configureProxy(aiNetwork, value),
    stopGateway: stopGateways,
    probeUrl: () => agentSettings.endpoint()
  })
  let credentialBackend: ReturnType<typeof openAgentAccountBackend> | undefined
  const agentSettings = new AgentSettingsService(userData, {
    changed: options.notifySettings,
    accounts: new RemoteChatGptAccounts(async cleanup => {
      if (!cleanup) await guard()
      if (!credentialBackend) {
        if (cleanup) throw Error('AGENT_CHATGPT_OWNER_CLOSED')
        credentialBackend = openAgentAccountBackend({
          accounts: agentSettings.privateStateStore('agent-chatgpt-accounts.v1'),
          sessions: agentSettings.privateStateStore('agent-credential-sessions.v1'),
          studio: agentSettings.privateStateStore('agent-aistudio-sessions.v1'),
          gemini: agentSettings.privateStateStore('agent-gemini-web-sessions.v1'),
          studioRuntimeRoots: aiStudioRuntimeRoots(join(resourceRoot, 'google-runtime')),
          tokenFile: join(userData, 'agent-settings', 'chatgpt-access-token'),
          fetch: ((input, init) => aiNetwork.fetch(input as string, init)) as typeof fetch,
          guard: operation => operation === 'release' ? Promise.resolve() : guard(),
          configureSession: async isolated => configureProxy(isolated, await proxy.currentSettings())
        }).catch(error => { credentialBackend = undefined; throw error })
      }
      return (await credentialBackend).endpoint.admin
    }, async () => {
      await verifyAgentResources(true)
      return JSON.parse(await readFile(join(resourceRoot, 'google-runtime', 'runtime.json'), 'utf8'))
    }),
    stopGateway: stopGateways,
    applyToolPolicy: async policy => {
      const current = personaGateway.currentConnection()
      if (current) await putAgentToolPolicy(current, policy)
    },
    fetch: ((input, init) => aiNetwork.fetch(input as string, init)) as typeof fetch,
    openExternal: createAgentAuthBrowser(url => shell.openExternal(url)),
    secretStorageAvailable: () => process.platform === 'win32',
    selectedAccount: async () => {
      const selected = (await engine.listAccounts()).filter(value => value.selected && value.state !== 'disabled')
      if (selected.length > 1) throw Error('AGENT_SETTINGS_ACCOUNT_INVALID')
      return selected[0]?.id ?? null
    },
    accountHistory: async id => {
      const account = (await engine.listAccounts()).find(value => value.id === id)
      if (!account) throw Error('AGENT_SETTINGS_ACCOUNT_INVALID')
      return accountHistory.observe(account)
    }
  })
  const accountHistory = new AgentAccountHistory(agentSettings.privateStateStore('agent-account-history.v1'))
  const getBridge = async () => { await guard(); await verifyAgentResources(); return bridge.start() }
  const gatewayOptions = {
    userDataPath: userData,
    desktopEngineBridge: getBridge,
    developmentServerPath: join(resourceRoot, 'WeFlow-Lite-Agent-Service.exe'),
    agentHostPath: join(resourceRoot, 'weflow-lite-agent-host.cjs'),
    configurationVersion: () => String(agentSettings.configurationVersion()),
    startupTimeoutMs: 30_000
  }
  const dependencies = {
    diagnostic: options.diagnostics,
    environment: () => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(?:ALPHA_|WEFLOW_LITE_AGENT_|ELECTRON_|NODE_OPTIONS|NODE_PATH)/i.test(key)))
  }
  const personaGateway = new PersonaGatewayService({
    ...gatewayOptions,
    desktopBootstrapBarrier: true,
    agentConfiguration: async () => { await guard(); return agentSettings.runtimeConfiguration() },
    agentProxyEnvironment: (url, env) => proxy.gatewayEnvironment(url, env)
  }, dependencies)
  const historyGateway = new PersonaGatewayService({
    ...gatewayOptions,
    readOnlyHistory: true,
    executionRoot: join(userData, 'agent-history-reader'),
    agentConfiguration: async () => { await guard(); return agentSettings.historyConfiguration() }
  }, dependencies)
  async function stopGateways() {
    await Promise.allSettled([personaGateway.stop(), historyGateway.stop()])
  }
  await agentSettings.initialize()
  await proxy.initialize()
  const memoryRunner = new AgentMemoryRunner(personaGateway, revision => agentSettings.assertRevision(revision))
  const memory = new AgentUserMemory({ store: agentSettings.privateStateStore('agent-user-memory.v1'), complete: (...args) => memoryRunner.complete(...args) })
  const memoryClient = new AgentMemoryClient(personaGateway)
  const branches = new AgentBranchStore(name => agentSettings.privateStateStore(name))
  const localChat = new AgentChatClient(personaGateway, {
    binding: () => agentSettings.chatBinding(), readBinding: () => agentSettings.chatBinding(true),
    store: agentSettings.privateStateStore('agent-chat-journal.v1'),
    branches,
    attachments: new AgentAttachmentStore(agentSettings.privateStateStore('agent-uploads.v1'), name => agentSettings.privateStateStore(name)),
    threads: new AgentThreadStore(agentSettings.privateStateStore('agent-chat-threads.v1')),
    historyCache: new AgentHistoryCache(agentSettings.privateStateStore('agent-chat-history-complete.v1')),
    historyGateway, memory,
    nameThreads: async () => !['google-aistudio','google-gemini-web'].includes((await agentSettings.runtimeConfiguration()).providerKind),
    historyArchiveEvents: (id, frontier) => readArchivedAgentEvents(userData, 'local', id, frontier),
    historyRun: id => readArchivedAgentRun(userData, id),
    readSource: (runs, reference, eventSequence) => readArchivedAgentSource({ userData, ownerId: 'local', runs, reference, eventSequence }),
    readWorkNotes: (runId, eventSequence, cursor) => readArchivedAgentWorkNotes({ userData, ownerId: 'local', runId, eventSequence, cursor }),
    prepareImage: prepareAgentImage,
    allowTool: async name => { await agentSettings.allowTool(name) },
    deleteTranscript: (scopeId, profileId) => memoryClient.deleteScope(scopeId, profileId)
  })
  const agentChat = withAgentBranches(localChat, branches, () => agentSettings.chatBinding(true))
  const checkedAgentSettings = async (event: IpcMainInvokeEvent) => { await guard(event); return agentSettings }
  const guardedAgent = async <T>(event: IpcMainInvokeEvent, action: () => Promise<T>): Promise<T> => {
    await guard(event)
    const value = await action()
    await guard(event)
    return value
  }
  const openedCopies = join(userData, 'agent-opened-copies')
  const openAttachment = (event: IpcMainInvokeEvent, context: string, id: string) => guardedAgent(event, async () => {
    const { meta, bytes } = await agentChat.attachment(context, id)
    if (!/\\.(?:png|jpg|jpeg|gif|webp|pdf|txt|md|csv|json|docx|xlsx|pptx)$/i.test(meta.name)) throw Error('FILE_ATTACHMENT_OPEN_BLOCKED')
    const path = await writeAgentAttachmentCopy(meta.name, bytes, openedCopies)
    await guard(event)
    if ((await agentChat.session(true)).contextId !== context) throw Error('AGENT_CHAT_CONTEXT_CHANGED')
    if (await shell.openPath(path)) throw Error('AGENT_CHAT_ATTACHMENT_OPEN_FAILED')
    return true
  })
  ipcMain.handle(IPC_CHANNELS.agentChatOpenAttachment, openAttachment)
  ipcMain.handle(IPC_CHANNELS.agentChatPreviewAttachment, (event, context: string, name: string, bytes: Uint8Array) =>
    guardedAgent(event, async () => openAttachment(event, context, (await agentChat.draftAttachment(context, name, bytes)).id)))
  ipcMain.handle(IPC_CHANNELS.agentChatSession, (event, metadataOnly?: boolean, threadId?: string) => guardedAgent(event, () => agentChat.session(metadataOnly, threadId)))
  ipcMain.handle(IPC_CHANNELS.getAgentSettings, async (event, localOnly?: boolean) => (await checkedAgentSettings(event)).get(localOnly))
  ipcMain.handle(IPC_CHANNELS.updateAgentSettings, async (event, config: unknown) => (await checkedAgentSettings(event)).update(config))
  ipcMain.handle(IPC_CHANNELS.listAgentModels, async (event, request: unknown) => (await checkedAgentSettings(event)).listModels(request))
  ipcMain.handle(IPC_CHANNELS.refreshAgentModels, async event => (await checkedAgentSettings(event)).refreshModels())
  ipcMain.handle(IPC_CHANNELS.getAgentQuota, async (event, id: unknown) => (await checkedAgentSettings(event)).quota(id))
  ipcMain.handle(IPC_CHANNELS.saveAgentProvider, async (event, draft: unknown) => (await checkedAgentSettings(event)).saveProvider(draft))
  ipcMain.handle(IPC_CHANNELS.removeAgentProvider, async (event, id: unknown) => (await checkedAgentSettings(event)).removeProvider(id))
  ipcMain.handle(IPC_CHANNELS.useAgentModel, async (event, selection: unknown) => (await checkedAgentSettings(event)).useModel(selection))
  ipcMain.handle(IPC_CHANNELS.setAgentToolApproval, async (event, update: unknown, localOnly?: boolean) => (await checkedAgentSettings(event)).setToolApproval(update, localOnly))
  ipcMain.handle(IPC_CHANNELS.saveAgentModelSettings, async (event, update: unknown) => (await checkedAgentSettings(event)).saveModelSettings(update))
  ipcMain.handle(IPC_CHANNELS.signInAgentChatGpt, async (event, request: unknown) => (await checkedAgentSettings(event)).signInChatGpt(request))
  ipcMain.handle(IPC_CHANNELS.signInAgentGoogle, async (event, request: unknown) => (await checkedAgentSettings(event)).signInGoogle(request))
  ipcMain.handle(IPC_CHANNELS.signInAgentGeminiWeb, async (event, request: unknown) => (await checkedAgentSettings(event)).signInGeminiWeb(request))
  ipcMain.handle(IPC_CHANNELS.signInAgentGoogleWeb, async (event, request: unknown) => (await checkedAgentSettings(event)).signInGoogleWeb(request))
  ipcMain.handle(IPC_CHANNELS.signInAgentAiStudio, async (event, request: unknown) => (await checkedAgentSettings(event)).signInAiStudio(request))
  ipcMain.handle(IPC_CHANNELS.cancelAgentGoogleSignIn, async event => (await checkedAgentSettings(event)).cancelGoogleSignIn())
  ipcMain.handle(IPC_CHANNELS.signOutAgentGoogle, async (event, id: unknown) => (await checkedAgentSettings(event)).signOutGoogle(id))
  ipcMain.handle(IPC_CHANNELS.cancelAgentChatGptSignIn, async event => (await checkedAgentSettings(event)).cancelChatGptSignIn())
  ipcMain.handle(IPC_CHANNELS.signOutAgentChatGpt, async (event, id: unknown) => (await checkedAgentSettings(event)).signOutChatGpt(id))
  ipcMain.handle(IPC_CHANNELS.agentChatThreads, (event, contextId: string, localOnly?: boolean) => guardedAgent(event, () => agentChat.threads(contextId, localOnly)))
  ipcMain.handle(IPC_CHANNELS.agentChatHistory, (event, contextId: string, threadId: string, before?: string) => guardedAgent(event, () => agentChat.history(contextId, threadId, before)))
  ipcMain.handle(IPC_CHANNELS.agentChatCachedHistory, (event, contextId: string, threadId: string) => guardedAgent(event, () => agentChat.cachedHistory(contextId, threadId)))
  ipcMain.handle(IPC_CHANNELS.agentChatUpdateThread, (event, input: unknown) => guardedAgent(event, () => agentChat.updateThread(input)))
  ipcMain.handle(IPC_CHANNELS.agentChatDeleteThread, (event, contextId: string, threadId: string) => guardedAgent(event, () => agentChat.deleteThread(contextId, threadId)))
  ipcMain.handle(IPC_CHANNELS.agentChatClearThreads, (event, contextId: string) => guardedAgent(event, () => agentChat.clearThreads(contextId)))
  ipcMain.handle(IPC_CHANNELS.agentChatEvents, (event, runId: string, after?: string) => guardedAgent(event, () => agentChat.events(runId, after)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemory, (event, contextId: string) => guardedAgent(event, async () => {
    try { return await agentChat.memory(contextId) }
    catch (error) {
      if (error instanceof Error && ['AGENT_CHAT_CONTEXT_CHANGED', 'AGENT_SETTINGS_TRANSITIONING'].includes(error.message)) return null
      throw error
    }
  }))
  ipcMain.handle(IPC_CHANNELS.agentChatMemoryInitialize, (event, contextId: string, action: unknown) => guardedAgent(event, () => agentChat.initializeMemory(contextId, action)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemoryAutoUpdate, (event, contextId: string, enabled: unknown) => guardedAgent(event, () => agentChat.setMemoryAutoUpdate(contextId, enabled)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemoryEnabled, (event, contextId: string, enabled: unknown) => guardedAgent(event, () => agentChat.setMemoryEnabled(contextId, enabled)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemorySave, (event, draft: unknown) => guardedAgent(event, () => agentChat.saveMemory(draft)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemoryDelete, (event, contextId: string, id: unknown) => guardedAgent(event, () => agentChat.deleteMemory(contextId, id)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemoryClear, (event, contextId: string) => guardedAgent(event, () => agentChat.clearMemory(contextId)))
  ipcMain.handle(IPC_CHANNELS.agentChatMemoryInstruct, (event, contextId: string, instruction: unknown) => guardedAgent(event, () => agentChat.instructMemory(contextId, instruction)))
  ipcMain.handle(IPC_CHANNELS.agentChatSend, (event, input: unknown) => guardedAgent(event, () => agentChat.send(input)))
  ipcMain.handle(IPC_CHANNELS.agentChatBranchThread, (event, input: import('../shared/agent-branch').AgentBranchRequest) => guardedAgent(event, () => agentChat.branchThread(input)))
  ipcMain.handle(IPC_CHANNELS.agentChatPrepare, (event, input: unknown) => guardedAgent(event, () => agentChat.prepare(input)))
  ipcMain.handle(IPC_CHANNELS.agentChatResume, (event, input: unknown) => guardedAgent(event, () => agentChat.resume(input)))
  ipcMain.handle(IPC_CHANNELS.agentChatTrace, (event, runId: string) => guardedAgent(event, () => agentChat.trace(runId)))
  ipcMain.handle(IPC_CHANNELS.agentChatSource, (event, runId: string, eventSequence: string, messageId?: string) => guardedAgent(event, () => agentChat.source(runId, eventSequence, messageId)))
  ipcMain.handle(IPC_CHANNELS.agentChatSourceMessage, (event, runId: string, messageId: string) => guardedAgent(event, () => agentChat.sourceMessage(runId, messageId)))
  ipcMain.handle(IPC_CHANNELS.agentChatWorkNotes, (event, runId: string, eventSequence: string, cursor?: string) => guardedAgent(event, () => agentChat.workNotes(runId, eventSequence, cursor)))
  ipcMain.handle(IPC_CHANNELS.agentChatReadRequest, (event, requestId: string) => guardedAgent(event, () => agentChat.readRequest(requestId)))
  ipcMain.handle(IPC_CHANNELS.agentChatReadRun, (event, runId: string) => guardedAgent(event, () => agentChat.readRun(runId)))
  ipcMain.handle(IPC_CHANNELS.agentChatCancel, (event, runId: string, partialText?: string) => guardedAgent(event, () => agentChat.cancel(runId, partialText)))
  ipcMain.handle(IPC_CHANNELS.agentChatApprovals, (event, runId: string) => guardedAgent(event, () => agentChat.approvals(runId)))
  ipcMain.handle(IPC_CHANNELS.agentChatInspectApproval, (event, approvalId: string) => guardedAgent(event, () => agentChat.inspectApproval(approvalId)))
  ipcMain.handle(IPC_CHANNELS.agentChatDecide, (event, input: unknown) => guardedAgent(event, () => agentChat.decide(input)))
  registerAgentWorkbenchIpc(ipcMain, {
    tasks: new AgentTaskClient(personaGateway, { historyGateway }),
    products: new AgentProductClient(personaGateway, { historyGateway }),
    chooseFolder: async event => {
      const parent = options.dialogParent(event as IpcMainInvokeEvent)
      if (!parent) throw Error('AGENT_WORKSPACE_CALLER_INVALID')
      const result = await dialog.showOpenDialog(parent, { title: '选择允许 AI 读取的文件夹', properties: ['openDirectory'] })
      return result.canceled ? null : result.filePaths[0] ?? null
    },
    guard: (event, action) => guardedAgent(event as IpcMainInvokeEvent, action),
  })
  return {
    suspend: async () => { await bridge.stop(); await stopGateways() },
    close: async () => {
      await bridge.stop()
      await stopGateways()
      const credentials = await credentialBackend?.catch(() => undefined)
      try { await credentials?.endpoint.close() } finally { closeAgentSecurity() }
      await rm(openedCopies, { recursive: true, force: true })
    }
  }
}
