import type { ContactDirectoryOptions, ContactDirectoryPage } from '../shared/contact-directory'
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_CHANNELS } from '../shared/integration'
import type { IntegrationBridge } from '../shared/integration'
import { readAvatarReply } from '../shared/desktop-read-reply'
import type { WindowChromeChange, WindowChromeState, WindowControlAction } from '../shared/window-chrome'
import { IPC_CHANNELS, type WeFlowLiteBridge, type WeFlowLiteAccount, type WeFlowLiteContact, type WeFlowLiteConversationPage, type WeFlowLiteEntitlement, type ApplicationLockReset, type ApplicationLockStatus, type ImageMediaStatus, type BackendStatus, type DatabaseKeyAcquisition, type DatabaseKeyAcquisitionWatch, type DatabaseKeyAcquisitionMode } from '../shared/bridge'

const WINDOW_PLATFORM = typeof process === 'object' && (process.platform === 'darwin' || process.platform === 'linux') ? process.platform : 'win32'

type ChatExportApi = NonNullable<WeFlowLiteBridge['chatExport']>
type ChatExportSnapshotValue = Parameters<Parameters<ChatExportApi['watch']>[1]>[0]

const bridge = Object.freeze({
  integration: Object.freeze({
    status: () => ipcRenderer.invoke(INTEGRATION_CHANNELS.status),
    configure: (enabled: boolean, port: number) => ipcRenderer.invoke(INTEGRATION_CHANNELS.configure, enabled, port),
    create: (draft: Parameters<IntegrationBridge['create']>[0]) => ipcRenderer.invoke(INTEGRATION_CHANNELS.create, draft),
    revoke: (id: string) => ipcRenderer.invoke(INTEGRATION_CHANNELS.revoke, id),
    capabilities: (id: string) => ipcRenderer.invoke(INTEGRATION_CHANNELS.capabilities, id),
    cancelTask: (id: string) => ipcRenderer.invoke(INTEGRATION_CHANNELS.cancelTask, id),
    deleteTask: (id: string) => ipcRenderer.invoke(INTEGRATION_CHANNELS.deleteTask, id)
  } satisfies IntegrationBridge),
  chatExport: Object.freeze({
    capabilities: () => ipcRenderer.invoke(IPC_CHANNELS.chatExportCapabilities) as ReturnType<ChatExportApi['capabilities']>,
    start: (request: Parameters<ChatExportApi['start']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.chatExportStart, request) as ReturnType<ChatExportApi['start']>,
    list: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.chatExportList, accountId) as ReturnType<ChatExportApi['list']>,
    watch: (jobId: string, listener: (snapshot: ChatExportSnapshotValue) => void) => {
      // Only this job's snapshots reach the listener, never the Electron event.
      const handler = (_event: unknown, snapshot: ChatExportSnapshotValue) => { if (snapshot?.jobId === jobId) listener(snapshot) }
      ipcRenderer.on(IPC_CHANNELS.chatExportSnapshot, handler)
      void ipcRenderer.invoke(IPC_CHANNELS.chatExportWatch, jobId).catch(() => undefined)
      let watching = true
      return () => {
        if (!watching) return
        watching = false
        ipcRenderer.removeListener(IPC_CHANNELS.chatExportSnapshot, handler)
        void ipcRenderer.invoke(IPC_CHANNELS.chatExportUnwatch, jobId).catch(() => undefined)
      }
    },
    cancel: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.chatExportCancel, jobId) as Promise<void>
  }),
  windowChrome: Object.freeze({
    platform: WINDOW_PLATFORM,
    control: (action: WindowControlAction, target?: string) => ipcRenderer.invoke(IPC_CHANNELS.windowChromeControl, action, target) as Promise<void>,
    state: (target?: string) => ipcRenderer.invoke(IPC_CHANNELS.windowChromeState, target) as Promise<WindowChromeState>,
    setSetupMode: (active: boolean) => ipcRenderer.invoke(IPC_CHANNELS.windowChromeSetup, active) as Promise<void>,
    onChange: (listener: (change: WindowChromeChange) => void) => {
      const handler = (_event: unknown, change: WindowChromeChange) => listener(change)
      ipcRenderer.on(IPC_CHANNELS.windowChromeChanged, handler)
      return () => { ipcRenderer.removeListener(IPC_CHANNELS.windowChromeChanged, handler) }
    }
  }),
  system: Object.freeze({
    getBackendStatus: () =>
      ipcRenderer.invoke(IPC_CHANNELS.getBackendStatus) as Promise<BackendStatus>,
    retryBackend: () => ipcRenderer.invoke(IPC_CHANNELS.retryBackend) as Promise<BackendStatus>,
    exportRecentDiagnostics: (anchor: import('../shared/diagnostic-export').DiagnosticExportAnchor) => ipcRenderer.invoke(IPC_CHANNELS.exportRecentDiagnostics,anchor) as Promise<import('../shared/diagnostic-export').DiagnosticExportResult>,
    reportRendererFailure: (notice?:import('../shared/diagnostic-export').RendererFailureNotice) => ipcRenderer.send(IPC_CHANNELS.reportRendererFailure,notice),
    rendererReady: () => ipcRenderer.invoke(IPC_CHANNELS.rendererReady) as Promise<void>,
    beginConversationPresentation: (ticket: number, action: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.beginConversationPresentation, ticket, action) as Promise<boolean>,
    reportConversationPresentation: (ticket: number, action?: number, elapsedMs?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.reportConversationPresentation, ticket, action, elapsedMs) as Promise<boolean>,
    reportAppearance: (theme: 'light' | 'dark') => ipcRenderer.invoke(IPC_CHANNELS.reportAppearance, theme) as Promise<void>
  }),
  agentChat: Object.freeze({
    openAttachment: (contextId: string, id: string, theme?: 'light'|'dark') => ipcRenderer.invoke(IPC_CHANNELS.agentChatOpenAttachment, contextId, id, theme) as Promise<boolean>,
    previewAttachment: (contextId: string, name: string, bytes: Uint8Array, theme?: 'light'|'dark') => ipcRenderer.invoke(IPC_CHANNELS.agentChatPreviewAttachment, contextId, name, bytes, theme) as Promise<boolean>,
    session: (metadataOnly?: boolean, threadId?: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatSession, metadataOnly, threadId) as ReturnType<WeFlowLiteBridge['agentChat']['session']>,
    threads: (contextId: string, localOnly?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.agentChatThreads, contextId, localOnly) as ReturnType<WeFlowLiteBridge['agentChat']['threads']>,
    history: (contextId: string, threadId: string, before?: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatHistory, contextId, threadId, before) as ReturnType<WeFlowLiteBridge['agentChat']['history']>,
    cachedHistory: (contextId: string, threadId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatCachedHistory, contextId, threadId) as ReturnType<WeFlowLiteBridge['agentChat']['cachedHistory']>,
    updateThread: (input: Parameters<WeFlowLiteBridge['agentChat']['updateThread']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentChatUpdateThread, input) as ReturnType<WeFlowLiteBridge['agentChat']['updateThread']>,
    deleteThread: (contextId: string, threadId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatDeleteThread, contextId, threadId) as ReturnType<WeFlowLiteBridge['agentChat']['deleteThread']>,
    branchThread: (input: import('../shared/agent-branch').AgentBranchRequest) => ipcRenderer.invoke(IPC_CHANNELS.agentChatBranchThread, input) as Promise<import('../shared/agent-branch').AgentBranchDraft>,
    clearThreads: (contextId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatClearThreads, contextId) as ReturnType<WeFlowLiteBridge['agentChat']['clearThreads']>,
    events: (runId: string, after?: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatEvents, runId, after) as ReturnType<WeFlowLiteBridge['agentChat']['events']>,
    memory: (contextId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemory, contextId) as ReturnType<WeFlowLiteBridge['agentChat']['memory']>,
    initializeMemory: (contextId: string, action: 'start' | 'later' | 'decline' | 'cancel') => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemoryInitialize, contextId, action),
    setMemoryAutoUpdate: (contextId: string, enabled: boolean) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemoryAutoUpdate, contextId, enabled) as ReturnType<WeFlowLiteBridge['agentChat']['setMemoryAutoUpdate']>,
    setMemoryEnabled: (contextId: string, enabled: boolean) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemoryEnabled, contextId, enabled) as ReturnType<WeFlowLiteBridge['agentChat']['setMemoryEnabled']>,
    saveMemory: (draft: Parameters<WeFlowLiteBridge['agentChat']['saveMemory']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemorySave, draft) as ReturnType<WeFlowLiteBridge['agentChat']['saveMemory']>,
    deleteMemory: (contextId: string, id: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemoryDelete, contextId, id) as ReturnType<WeFlowLiteBridge['agentChat']['deleteMemory']>,
    clearMemory: (contextId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemoryClear, contextId) as ReturnType<WeFlowLiteBridge['agentChat']['clearMemory']>,
    instructMemory: (contextId: string, instruction: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatMemoryInstruct, contextId, instruction) as ReturnType<WeFlowLiteBridge['agentChat']['instructMemory']>,
    send: (input: Parameters<WeFlowLiteBridge['agentChat']['send']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentChatSend, input) as ReturnType<WeFlowLiteBridge['agentChat']['send']>,
    prepare: (input: { contextId: string; threadId: string }) => ipcRenderer.invoke(IPC_CHANNELS.agentChatPrepare, input) as Promise<void>,
    resume: (input: Parameters<WeFlowLiteBridge['agentChat']['resume']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentChatResume, input) as ReturnType<WeFlowLiteBridge['agentChat']['resume']>,
    trace: (runId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatTrace, runId) as ReturnType<WeFlowLiteBridge['agentChat']['trace']>,
    source: (runId: string, eventSequence: string, messageId?: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatSource, runId, eventSequence, messageId) as ReturnType<WeFlowLiteBridge['agentChat']['source']>,
    sourceMessage: (runId: string, messageId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatSourceMessage, runId, messageId) as ReturnType<WeFlowLiteBridge['agentChat']['sourceMessage']>,
    workNotes: (runId: string, eventSequence: string, cursor?: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatWorkNotes, runId, eventSequence, cursor) as ReturnType<WeFlowLiteBridge['agentChat']['workNotes']>,
    readRequest: (requestId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatReadRequest, requestId) as ReturnType<WeFlowLiteBridge['agentChat']['readRequest']>,
    readRun: (runId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatReadRun, runId) as ReturnType<WeFlowLiteBridge['agentChat']['readRun']>,
    cancel: (runId: string, partialText?: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatCancel, runId, partialText) as ReturnType<WeFlowLiteBridge['agentChat']['cancel']>,
    approvals: (runId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatApprovals, runId) as ReturnType<WeFlowLiteBridge['agentChat']['approvals']>,
    inspectApproval: (approvalId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentChatInspectApproval, approvalId) as ReturnType<WeFlowLiteBridge['agentChat']['inspectApproval']>,
    decide: (input: Parameters<WeFlowLiteBridge['agentChat']['decide']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentChatDecide, input) as ReturnType<WeFlowLiteBridge['agentChat']['decide']>,
  }),
  agentTask: Object.freeze({
    createDeepAnalysisTask: (input: Parameters<WeFlowLiteBridge['agentTask']['createDeepAnalysisTask']>[0], idempotencyKey: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskCreate, input, idempotencyKey) as ReturnType<WeFlowLiteBridge['agentTask']['createDeepAnalysisTask']>,
    listTasks: (options?: Parameters<WeFlowLiteBridge['agentTask']['listTasks']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskList, options) as ReturnType<WeFlowLiteBridge['agentTask']['listTasks']>,
    getTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskGet, taskId) as ReturnType<WeFlowLiteBridge['agentTask']['getTask']>,
    addGuidance: (taskId: string, expectedRevision: number, body: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskAddGuidance, taskId, expectedRevision, body) as ReturnType<WeFlowLiteBridge['agentTask']['addGuidance']>,
    transitionTask: (taskId: string, expectedRevision: number, to: Parameters<WeFlowLiteBridge['agentTask']['transitionTask']>[2]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskTransition, taskId, expectedRevision, to) as ReturnType<WeFlowLiteBridge['agentTask']['transitionTask']>,
    listArtifacts: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskArtifacts, taskId) as ReturnType<WeFlowLiteBridge['agentTask']['listArtifacts']>,
    getArtifact: (artifactId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskArtifact, artifactId) as ReturnType<WeFlowLiteBridge['agentTask']['getArtifact']>,
    reviseArtifact: (artifactId: string, expectedRevision: number, input: Parameters<WeFlowLiteBridge['agentTask']['reviseArtifact']>[2]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskReviseArtifact, artifactId, expectedRevision, input) as ReturnType<WeFlowLiteBridge['agentTask']['reviseArtifact']>,
    createTableArtifact: (taskId: string, input: Parameters<WeFlowLiteBridge['agentTask']['createTableArtifact']>[1]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskCreateTableArtifact, taskId, input) as ReturnType<WeFlowLiteBridge['agentTask']['createTableArtifact']>,
    setTaskBudget: (taskId: string, budgetLimit: number) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskSetBudget, taskId, budgetLimit) as ReturnType<WeFlowLiteBridge['agentTask']['setTaskBudget']>,
    listDelegations: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskListDelegations, taskId) as ReturnType<WeFlowLiteBridge['agentTask']['listDelegations']>,
    createDelegation: (taskId: string, input: Parameters<WeFlowLiteBridge['agentTask']['createDelegation']>[1], idempotencyKey: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskCreateDelegation, taskId, input, idempotencyKey) as ReturnType<WeFlowLiteBridge['agentTask']['createDelegation']>,
    startAnalysis: (taskId: string, expectedRevision: number, idempotencyKey: string, strategy?: Parameters<WeFlowLiteBridge['agentTask']['startAnalysis']>[3]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskStartAnalysis, taskId, expectedRevision, idempotencyKey, strategy) as ReturnType<WeFlowLiteBridge['agentTask']['startAnalysis']>,
    readAnalysis: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskReadAnalysis, taskId) as ReturnType<WeFlowLiteBridge['agentTask']['readAnalysis']>,
    listAssociations: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskAssociations, taskId) as ReturnType<WeFlowLiteBridge['agentTask']['listAssociations']>,
    createAssociation: (taskId: string, input: Parameters<WeFlowLiteBridge['agentTask']['createAssociation']>[1]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskCreateAssociation, taskId, input) as ReturnType<WeFlowLiteBridge['agentTask']['createAssociation']>,
    changeAssociation: (taskId: string, associationId: string, input: Parameters<WeFlowLiteBridge['agentTask']['changeAssociation']>[2]) => ipcRenderer.invoke(IPC_CHANNELS.agentTaskChangeAssociation, taskId, associationId, input) as ReturnType<WeFlowLiteBridge['agentTask']['changeAssociation']>,
  }),
  agentProduct: Object.freeze({
    createObjective: (input: Parameters<WeFlowLiteBridge['agentProduct']['createObjective']>[0], idempotencyKey: string) => ipcRenderer.invoke(IPC_CHANNELS.agentProductCreateObjective, input, idempotencyKey) as ReturnType<WeFlowLiteBridge['agentProduct']['createObjective']>,
    listObjectives: (options?: Parameters<WeFlowLiteBridge['agentProduct']['listObjectives']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductListObjectives, options) as ReturnType<WeFlowLiteBridge['agentProduct']['listObjectives']>,
    getObjective: (objectiveId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentProductGetObjective, objectiveId) as ReturnType<WeFlowLiteBridge['agentProduct']['getObjective']>,
    changeObjectiveState: (objectiveId: string, expectedRevision: number, to: Parameters<WeFlowLiteBridge['agentProduct']['changeObjectiveState']>[2], reason: string) => ipcRenderer.invoke(IPC_CHANNELS.agentProductChangeObjectiveState, objectiveId, expectedRevision, to, reason) as ReturnType<WeFlowLiteBridge['agentProduct']['changeObjectiveState']>,
    changeObjectiveGoal: (objectiveId: string, expectedRevision: number, change: Parameters<WeFlowLiteBridge['agentProduct']['changeObjectiveGoal']>[2]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductChangeObjectiveGoal, objectiveId, expectedRevision, change) as ReturnType<WeFlowLiteBridge['agentProduct']['changeObjectiveGoal']>,
    raiseObjectiveBudget: (objectiveId: string, expectedRevision: number, budgetLimit: number) => ipcRenderer.invoke(IPC_CHANNELS.agentProductRaiseObjectiveBudget, objectiveId, expectedRevision, budgetLimit) as ReturnType<WeFlowLiteBridge['agentProduct']['raiseObjectiveBudget']>,
    scheduleObjectiveWake: (objectiveId: string, expectedRevision: number, wake: Parameters<WeFlowLiteBridge['agentProduct']['scheduleObjectiveWake']>[2]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductScheduleObjectiveWake, objectiveId, expectedRevision, wake) as ReturnType<WeFlowLiteBridge['agentProduct']['scheduleObjectiveWake']>,
    chooseWorkspaceFolder: () => ipcRenderer.invoke(IPC_CHANNELS.agentProductChooseWorkspaceFolder) as ReturnType<WeFlowLiteBridge['agentProduct']['chooseWorkspaceFolder']>,
    grantWorkspace: (grant: Parameters<WeFlowLiteBridge['agentProduct']['grantWorkspace']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductGrantWorkspace, grant) as ReturnType<WeFlowLiteBridge['agentProduct']['grantWorkspace']>,
    listWorkspaces: (options?: Parameters<WeFlowLiteBridge['agentProduct']['listWorkspaces']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductListWorkspaces, options) as ReturnType<WeFlowLiteBridge['agentProduct']['listWorkspaces']>,
    revokeWorkspace: (leaseId: string, expectedRevision: number) => ipcRenderer.invoke(IPC_CHANNELS.agentProductRevokeWorkspace, leaseId, expectedRevision) as ReturnType<WeFlowLiteBridge['agentProduct']['revokeWorkspace']>,
    readWorkspaceFile: (leaseId: string, path: string, options?: Parameters<WeFlowLiteBridge['agentProduct']['readWorkspaceFile']>[2]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductReadWorkspaceFile, leaseId, path, options) as ReturnType<WeFlowLiteBridge['agentProduct']['readWorkspaceFile']>,
    listActions: (options?: Parameters<WeFlowLiteBridge['agentProduct']['listActions']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.agentProductListActions, options) as ReturnType<WeFlowLiteBridge['agentProduct']['listActions']>,
    getAction: (actionId: string) => ipcRenderer.invoke(IPC_CHANNELS.agentProductGetAction, actionId) as ReturnType<WeFlowLiteBridge['agentProduct']['getAction']>,
    recalculateArtifact: (artifactId: string, expectedRevision: number) => ipcRenderer.invoke(IPC_CHANNELS.agentProductRecalculateArtifact, artifactId, expectedRevision) as ReturnType<WeFlowLiteBridge['agentProduct']['recalculateArtifact']>,
  }),
  agentSettings: Object.freeze({
    onChanged: (listener:()=>void) => { const changed=()=>listener();ipcRenderer.on(IPC_CHANNELS.agentSettingsChanged,changed);return()=>ipcRenderer.removeListener(IPC_CHANNELS.agentSettingsChanged,changed) },
    get: (localOnly?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.getAgentSettings, localOnly) as ReturnType<WeFlowLiteBridge['agentSettings']['get']>,
    update: (config: Parameters<WeFlowLiteBridge['agentSettings']['update']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.updateAgentSettings, config) as ReturnType<WeFlowLiteBridge['agentSettings']['update']>,
    listModels: (request: Parameters<WeFlowLiteBridge['agentSettings']['listModels']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.listAgentModels, request) as ReturnType<WeFlowLiteBridge['agentSettings']['listModels']>,
    refreshModels: () => ipcRenderer.invoke(IPC_CHANNELS.refreshAgentModels) as ReturnType<WeFlowLiteBridge['agentSettings']['refreshModels']>,
    quota: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.getAgentQuota, providerId) as ReturnType<WeFlowLiteBridge['agentSettings']['quota']>,
    saveProvider: (draft: Parameters<WeFlowLiteBridge['agentSettings']['saveProvider']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.saveAgentProvider, draft) as ReturnType<WeFlowLiteBridge['agentSettings']['saveProvider']>,
    removeProvider: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.removeAgentProvider, id) as ReturnType<WeFlowLiteBridge['agentSettings']['removeProvider']>,
    useModel: (selection: Parameters<WeFlowLiteBridge['agentSettings']['useModel']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.useAgentModel, selection) as ReturnType<WeFlowLiteBridge['agentSettings']['useModel']>,
    setToolApproval: (update: Parameters<WeFlowLiteBridge['agentSettings']['setToolApproval']>[0], localOnly?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.setAgentToolApproval, update, localOnly) as ReturnType<WeFlowLiteBridge['agentSettings']['setToolApproval']>,
    saveModelSettings: (update: Parameters<WeFlowLiteBridge['agentSettings']['saveModelSettings']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.saveAgentModelSettings, update) as ReturnType<WeFlowLiteBridge['agentSettings']['saveModelSettings']>,
    signInChatGpt: (request: Parameters<WeFlowLiteBridge['agentSettings']['signInChatGpt']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.signInAgentChatGpt, request) as ReturnType<WeFlowLiteBridge['agentSettings']['signInChatGpt']>,
    signInGoogle: (request: Parameters<WeFlowLiteBridge['agentSettings']['signInGoogle']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.signInAgentGoogle, request) as ReturnType<WeFlowLiteBridge['agentSettings']['signInGoogle']>,
    signInGoogleWeb: (request: Parameters<WeFlowLiteBridge['agentSettings']['signInGoogleWeb']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.signInAgentGoogleWeb, request) as ReturnType<WeFlowLiteBridge['agentSettings']['signInGoogleWeb']>,
    signInGeminiWeb: (request: Parameters<WeFlowLiteBridge['agentSettings']['signInGeminiWeb']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.signInAgentGeminiWeb, request) as ReturnType<WeFlowLiteBridge['agentSettings']['signInGeminiWeb']>,
    signInAiStudio: (request: Parameters<WeFlowLiteBridge['agentSettings']['signInAiStudio']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.signInAgentAiStudio, request) as ReturnType<WeFlowLiteBridge['agentSettings']['signInAiStudio']>,
    cancelGoogleSignIn: () => ipcRenderer.invoke(IPC_CHANNELS.cancelAgentGoogleSignIn) as ReturnType<WeFlowLiteBridge['agentSettings']['cancelGoogleSignIn']>,
    signOutGoogle: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.signOutAgentGoogle, providerId) as ReturnType<WeFlowLiteBridge['agentSettings']['signOutGoogle']>,
    cancelChatGptSignIn: () => ipcRenderer.invoke(IPC_CHANNELS.cancelAgentChatGptSignIn) as ReturnType<WeFlowLiteBridge['agentSettings']['cancelChatGptSignIn']>,
    signOutChatGpt: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.signOutAgentChatGpt, providerId) as ReturnType<WeFlowLiteBridge['agentSettings']['signOutChatGpt']>,
  }),
  license: Object.freeze({
    capabilities: () => ipcRenderer.invoke(IPC_CHANNELS.getCapabilities) as Promise<WeFlowLiteEntitlement | null>
  }),
  security: Object.freeze({
    getApplicationLockStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getApplicationLockStatus) as Promise<ApplicationLockStatus>,
    unlockApplication: (password?: string) => ipcRenderer.invoke(IPC_CHANNELS.unlockApplication, password) as Promise<ApplicationLockStatus>,
    resetApplicationLock: () => ipcRenderer.invoke(IPC_CHANNELS.resetApplicationLock) as Promise<ApplicationLockReset>
  }),
  accounts: Object.freeze({
    readDataKey: (request: Parameters<WeFlowLiteBridge['accounts']['readDataKey']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.readAccountDataKey, request) as ReturnType<WeFlowLiteBridge['accounts']['readDataKey']>,
    detectDataSources: () => ipcRenderer.invoke(IPC_CHANNELS.detectAccountDataSources) as ReturnType<NonNullable<WeFlowLiteBridge['accounts']['detectDataSources']>>,
    chooseDatabaseDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.chooseAccountDataDirectory) as ReturnType<NonNullable<WeFlowLiteBridge['accounts']['chooseDatabaseDirectory']>>,
    discover: (sourceLocationId: string) => ipcRenderer.invoke(IPC_CHANNELS.discoverAccounts, sourceLocationId) as Promise<WeFlowLiteAccount[]>,
    importDatabaseKey: (accountId: string, databaseKeyHex: string) => ipcRenderer.invoke(IPC_CHANNELS.importDatabaseKey, accountId, databaseKeyHex) as Promise<WeFlowLiteAccount>,
    acquireDatabaseKey: (accountId: string, processId: number, mode?: DatabaseKeyAcquisitionMode, timeoutSeconds?: number) => ipcRenderer.invoke(IPC_CHANNELS.acquireDatabaseKey, accountId, processId, mode, timeoutSeconds) as Promise<DatabaseKeyAcquisition>,
    watchDatabaseKeyAcquisition: (accountId: string, afterEventSeq?: number) => ipcRenderer.invoke(IPC_CHANNELS.watchDatabaseKeyAcquisition, accountId, afterEventSeq) as Promise<DatabaseKeyAcquisitionWatch>,
    readAccountAvatar: (url: string) => ipcRenderer.invoke(IPC_CHANNELS.readAccountAvatar, url).then(readAvatarReply),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.listAccounts) as Promise<WeFlowLiteAccount[]>,
    select: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.selectAccount, accountId) as Promise<WeFlowLiteAccount>,
    remove: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.removeAccount, accountId) as Promise<{ removed: boolean; selectedAccountId: string }>
  }),
  conversations: Object.freeze({
    page: (accountId: string, options?: { pageSize?: number; cursor?: string }) => ipcRenderer.invoke(IPC_CHANNELS.listConversationPage, accountId, options) as Promise<WeFlowLiteConversationPage>,
    chooseExportDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.chooseChatExportDirectory) as Promise<string | null>,
    revealExport: (path: string) => ipcRenderer.invoke(IPC_CHANNELS.revealChatExport, path) as Promise<void>,
    readExportManifest: (path: string) => ipcRenderer.invoke(IPC_CHANNELS.readChatExportManifest, path) as ReturnType<WeFlowLiteBridge['conversations']['readExportManifest']>,
    exportStats: (accountId: string, conversationIds: string[], options?: { refresh?: boolean }) => ipcRenderer.invoke(IPC_CHANNELS.chatExportStats, accountId, conversationIds, options) as ReturnType<NonNullable<WeFlowLiteBridge['conversations']['exportStats']>>,
    export: (accountId: string, conversationId: string, format: string, destinationPath: string, includeMedia = false, range?: { startTimeUnixMs?: string; endTimeUnixMs?: string }) => ipcRenderer.invoke(IPC_CHANNELS.exportConversation, accountId, conversationId, format, destinationPath, includeMedia, range) as Promise<{ destinationPath: string; format: string; itemCount: number; mediaManifestPath?: string; mediaIncluded?: number; mediaFailed?: number }>
  }),
  jobs: Object.freeze({
    listChatExportRuns: (request: Parameters<WeFlowLiteBridge['jobs']['listChatExportRuns']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.listChatExportRuns, request) as ReturnType<WeFlowLiteBridge['jobs']['listChatExportRuns']>,
    getChatExportRun: (request: Parameters<WeFlowLiteBridge['jobs']['getChatExportRun']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.getChatExportRun, request) as ReturnType<WeFlowLiteBridge['jobs']['getChatExportRun']>,
    listChatExportAttempts: (request: Parameters<WeFlowLiteBridge['jobs']['listChatExportAttempts']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.listChatExportAttempts, request) as ReturnType<WeFlowLiteBridge['jobs']['listChatExportAttempts']>,
    getChatExportAttempt: (request: Parameters<WeFlowLiteBridge['jobs']['getChatExportAttempt']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.getChatExportAttempt, request) as ReturnType<WeFlowLiteBridge['jobs']['getChatExportAttempt']>,
    retryChatExportAttempt: (request: Parameters<WeFlowLiteBridge['jobs']['retryChatExportAttempt']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.retryChatExportAttempt, request) as ReturnType<WeFlowLiteBridge['jobs']['retryChatExportAttempt']>,
    revealChatExportRun: (request: Parameters<WeFlowLiteBridge['jobs']['revealChatExportRun']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.revealChatExportRun, request) as ReturnType<WeFlowLiteBridge['jobs']['revealChatExportRun']>,
    listChatExportSchedules: (request: Parameters<WeFlowLiteBridge['jobs']['listChatExportSchedules']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.listChatExportSchedules, request) as ReturnType<WeFlowLiteBridge['jobs']['listChatExportSchedules']>,
    getChatExportSchedule: (request: Parameters<WeFlowLiteBridge['jobs']['getChatExportSchedule']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.getChatExportSchedule, request) as ReturnType<WeFlowLiteBridge['jobs']['getChatExportSchedule']>,
    saveChatExportSchedule: (request: Parameters<WeFlowLiteBridge['jobs']['saveChatExportSchedule']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.saveChatExportSchedule, request) as ReturnType<WeFlowLiteBridge['jobs']['saveChatExportSchedule']>,
    deleteChatExportSchedule: (request: Parameters<WeFlowLiteBridge['jobs']['deleteChatExportSchedule']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.deleteChatExportSchedule, request) as ReturnType<WeFlowLiteBridge['jobs']['deleteChatExportSchedule']>,
    runChatExportScheduleNow: (request: Parameters<WeFlowLiteBridge['jobs']['runChatExportScheduleNow']>[0]) => ipcRenderer.invoke(IPC_CHANNELS.runChatExportScheduleNow, request) as ReturnType<WeFlowLiteBridge['jobs']['runChatExportScheduleNow']>
  }),
  data: Object.freeze({
    contactDirectory: (accountId: string, options: ContactDirectoryOptions) => ipcRenderer.invoke(IPC_CHANNELS.contactDirectory, accountId, options) as Promise<ContactDirectoryPage>,
    contacts: (accountId: string, query?: string, pageSize?: number, offset?: number) => ipcRenderer.invoke(IPC_CHANNELS.listContacts, accountId, query, pageSize, offset) as Promise<WeFlowLiteContact[]>
  }),
  analysis: Object.freeze({
    aggregate: Object.freeze({
      start: (accountId: string, request: import('../shared/aggregate-analysis').WeFlowLiteAggregateRequest) => ipcRenderer.invoke(IPC_CHANNELS.startAggregateAnalysis, accountId, request) as Promise<import('../shared/aggregate-analysis').WeFlowLiteAggregateStarted>,
      watch: (analysisId: string) => ipcRenderer.invoke(IPC_CHANNELS.watchAggregateAnalysis, analysisId) as Promise<import('../shared/aggregate-analysis').WeFlowLiteAggregateSnapshot>,
      cancel: (analysisId: string) => ipcRenderer.invoke(IPC_CHANNELS.cancelAggregateAnalysis, analysisId) as Promise<boolean>,
      saved: (accountId: string, request: import('../shared/aggregate-analysis').WeFlowLiteAggregateRequest) => ipcRenderer.invoke(IPC_CHANNELS.loadSavedAggregate, accountId, request) as Promise<import('../shared/aggregate-analysis').WeFlowLiteSavedAggregate | null>
    }),
    preferences: Object.freeze({
      get: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.getAnalyticsPreferences, accountId) as Promise<import('../shared/aggregate-analysis').AnalyticsPreferences>,

    }),
    reportExport: Object.freeze({
      capture: (rect: import('../shared/aggregate-analysis').ReportCaptureRect, target?: string) => ipcRenderer.invoke(IPC_CHANNELS.captureReportRegion, rect, target) as Promise<Uint8Array>,
      save: (folderName: string, files: readonly import('../shared/aggregate-analysis').ReportImageFile[]) => ipcRenderer.invoke(IPC_CHANNELS.saveReportImages, folderName, files) as Promise<{ saved: boolean; directory?: string }>,
      saveOne: (file: import('../shared/aggregate-analysis').ReportImageFile, target?: string) => ipcRenderer.invoke(IPC_CHANNELS.saveReportImage, file, target) as Promise<{ saved: boolean; fileName?: string }>
    })
  }),
  media: Object.freeze({
    getImageStatus: (accountId: string, verifySample?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.getImageMediaStatus, accountId, verifySample) as Promise<ImageMediaStatus>,
    configureImageKeyAuto: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.configureImageKeyAuto, accountId) as Promise<ImageMediaStatus>,
    configureImageKeyMemory: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.configureImageKeyMemory, accountId) as Promise<ImageMediaStatus>,
    configureImageKeyManual: (accountId: string, xorKey: number, aesKeyHex: string) => ipcRenderer.invoke(IPC_CHANNELS.configureImageKeyManual, accountId, xorKey, aesKeyHex) as Promise<ImageMediaStatus>,
    clearImageKey: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.clearImageKey, accountId) as Promise<ImageMediaStatus>
  })
})

export type RendererBridge = typeof bridge

contextBridge.exposeInMainWorld('weflowLite', bridge)
