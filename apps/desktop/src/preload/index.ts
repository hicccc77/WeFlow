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
    getFirstLaunchNoticeStatus: () =>
      ipcRenderer.invoke(IPC_CHANNELS.getFirstLaunchNoticeStatus) as Promise<import('../shared/first-launch-notice').FirstLaunchNoticeStatus>,
    acceptFirstLaunchNotice: () =>
      ipcRenderer.invoke(IPC_CHANNELS.acceptFirstLaunchNotice) as Promise<import('../shared/first-launch-notice').FirstLaunchNoticeStatus>,
    exportRecentDiagnostics: (anchor: import('../shared/diagnostic-export').DiagnosticExportAnchor) => ipcRenderer.invoke(IPC_CHANNELS.exportRecentDiagnostics,anchor) as Promise<import('../shared/diagnostic-export').DiagnosticExportResult>,
    reportRendererFailure: (notice?:import('../shared/diagnostic-export').RendererFailureNotice) => ipcRenderer.send(IPC_CHANNELS.reportRendererFailure,notice),
    rendererReady: () => ipcRenderer.invoke(IPC_CHANNELS.rendererReady) as Promise<void>,
    beginConversationPresentation: (ticket: number, action: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.beginConversationPresentation, ticket, action) as Promise<boolean>,
    reportConversationPresentation: (ticket: number, action?: number, elapsedMs?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.reportConversationPresentation, ticket, action, elapsedMs) as Promise<boolean>,
    reportAppearance: (theme: 'light' | 'dark') => ipcRenderer.invoke(IPC_CHANNELS.reportAppearance, theme) as Promise<void>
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
