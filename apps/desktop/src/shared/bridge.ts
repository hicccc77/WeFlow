import { DIAGNOSTIC_IPC_CHANNELS } from './diagnostic-export.ts'
import type { AccountDataKey, AccountDataKeyRequest } from './account-data-key'
import type { AccountDataSourceDetection, AccountDirectorySelection } from './account-discovery'
import type { WindowChromeBridge } from './window-chrome'
import type { ChatExportRunRecord } from './chat-export-schedule'
import type { ChatExportBridge, ChatExportStatsResult } from './chat-export-v2'
import type { ChatExportManifest } from './chat-export-manifest'
import type { ChatExportAttemptRecord } from './chat-export-attempt'
import type { ChatExportSchedulePlan, ChatScheduleList, ChatScheduleId, ChatScheduleCas, ChatScheduleSave, ChatScheduleListResult, ChatScheduleRunResult } from './chat-export-schedule'
export type { WeFlowLiteMessageDisplay, WeFlowLiteEmbeddedMessage } from './message-display'

export type BackendComponent = {
  component: string
  version: string
  buildId: string
  protocol: string
}

export type BackendStatus = {
  state: 'ready' | 'degraded' | 'unavailable'
  components: BackendComponent[]
  errorCode?: string
}

export type WeFlowLiteAccount = {
  removalPending?: boolean
  id: string
  sourceProfile: string
  dataSourcePath?: string
  subjectId: string
  displayName: string
  schemaProfile: string
  state: 'discovered' | 'ready' | 'locked' | 'degraded' | 'disabled'
  handleGeneration: string
  lastProbeAtUnixMs?: string
  lastErrorCode: string
  selected: boolean
  handleState: 'inactive' | 'waiting_for_probe' | 'waiting_for_key' | 'open' | 'error'
  activeHandleGeneration: string
  handleErrorCode: string
  capabilities: string[]
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  ready: boolean
}

export type DatabaseKeyAcquisitionMode = 'auto' | 'memory-scan' | 'runtime-capture'

// Progress of the latest acquisition for one account. message_key is stable;
// key material never appears in these events.
export type DatabaseKeyAcquisitionEvent = {
  eventSeq: number
  phase: number
  completedSteps: number
  totalSteps: number
  messageKey: string
  terminal: boolean
  errorCode: string
}

export type DatabaseKeyAcquisitionWatch = {
  active: boolean
  lastEventSeq: number
  events: DatabaseKeyAcquisitionEvent[]
}

export type DatabaseKeyAcquisition = {
  account: WeFlowLiteAccount
  evidence: {
    provider: string
    locatorKind: string
    targetFingerprintHex: string
    databaseProbeSucceeded: boolean
  }
}

export type WeFlowLiteConversation = {
  id: string
  accountId: string
  kind: number
  displayName: string
  avatarUri: string
  lastActivityUnixMs: string
  preview: string
  /** Raw WeChat ordering key; deliberately independent of message time. */
  sortTimestamp?: string
  /** Absent when the source does not provide the corresponding metadata. */
  isFolded?: boolean
  isPinned?: boolean
  /** SessionTable.unread_count; absent when the source has no count. */
  unreadCount?: number
  /** Do-not-disturb state when provided by the native store. */
  isMuted?: boolean
  officialAccountKind?: 'subscription' | 'service' | 'enterprise'
}

export type WeFlowLiteConversationPage = {
  items: WeFlowLiteConversation[]
  nextCursor: string
  presentationTicket?: number
}

export type WeFlowLiteMessage = {
  display?: import('./message-display').WeFlowLiteMessageDisplay
  mediaResolveToken?: string
  sourceToken?: string
  mutationLocator?: string
  senderId?: string
  platformMessageId?: string
  sourceType?: string
  id: string
  localId?: number
  serverId?: string
  conversationId: string
  sourceId: string
  sentAtUnixMs: string
  direction: number
  kind: string
  text: string
  voiceTranscript?: string
  /** `rendition` is set only by an explicit HD check: `full` or `thumbnail`. */
  refs: Array<{ kind: string; id: string; uri: string; mimeType: string; rendition?: string; displayUrl?: string }>
}

export type WeFlowLiteSearchResult = {
  id: string
  accountId: string
  conversationId: string
  sentAtUnixMs: string
  senderId: string
  text: string
  sourceType: string
  exactIdentity: boolean
  matchCount?: number
  /** Original server identity, when retained, so context navigation needs no page-local cache. */
  serverId?: string
}

export type WeFlowLiteNativeField = {
  name: string
  value: string
  valueKind: number
  truncated: boolean
}

export type { ContactDirectoryOptions, ContactDirectoryPage } from './contact-directory'

export type WeFlowLiteContact = {
  username: string
  displayName: string
  alias: string
  remark: string
  nickname: string
  avatarRef: string
  remoteAvatarRef?: string
  localType: number
  flags: string
  sourceTable: string
  fields: WeFlowLiteNativeField[]
}

export type WeFlowLiteAnalysisOptions = {
  /** Minutes east of UTC used for hour/day buckets, e.g. 480 for China. */
  utcOffsetMinutes?: number
}

export type WeFlowLiteAnnualMessageRef = { sentAtUnixMs: string; conversationId: string; displayName: string }

/** Account-wide aggregate for one calendar year in the requested UTC offset. */
export type WeFlowLiteAnnualReport = {
  year: number
  utcOffsetMinutes: number
  scannedMessages: number
  /** True when a scan budget or incomplete source limits the report; totals are lower bounds. */
  truncated: boolean
  totalMessages: number
  sentMessages: number
  receivedMessages: number
  activeDays: number
  activeConversations: number
  /** Most active conversations, descending by messages (at most 10). */
  topConversations: Array<{ conversationId: string; displayName: string; kind: number; messages: number; sent: number; received: number }>
  /** 7 × 24 counts, index 0 = Monday. */
  weekdayHourCounts: number[][]
  /** Local calendar date 'YYYY-MM-DD' → messages; days without messages are absent. */
  dailyCounts: Record<string, number>
  /** 12 entries, January first. */
  monthlyCounts: number[]
  /** Word-cloud terms, descending by count (at most 100). */
  topTerms: Array<{ term: string; count: number }>
  media: { image: number; voice: number; video: number; emoji: number; file: number; location: number }
  busiestDay?: { date: string; messages: number }
  /** Message whose local time of day is latest within 00:00–05:59. */
  latestNight?: WeFlowLiteAnnualMessageRef
  firstMessage?: WeFlowLiteAnnualMessageRef
}

export type WeFlowLiteMessagePage = { items: WeFlowLiteMessage[]; nextCursor: string }
export type WeFlowLiteMessagePageOptions = {
  pageSize?: number
  cursor?: string
  ascending?: boolean
  /** Exclusive lower bound in Unix ms ('-1' includes time zero); pair with
   * ascending: true to open history at a date. A cursor is only valid for the
   * bound it was issued with. */
  afterUnixMs?: string
  beforeUnixMs?: string
}

/** The opt-in run log kept on this computer: its switch, folder and current size. */
export type AppLogStatus = { enabled: boolean; directory: string; bytes: number }

/** What the main window's close button does after onboarding. */

/** Whether signing in to the computer starts WeFlow-Lite; `reason` says why this build cannot offer it. */

export type ImageMediaStatus = {
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  automaticSupported: boolean
  memoryScanSupported: boolean
  provider: string
  sampleUri: string
  errorCode: string
}

export type ApplicationLockStatus = {
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  locked: boolean
  availability: 'unknown' | 'unsupported-platform' | 'provider-unavailable' | 'not-provisioned' | 'ready' | 'inconsistent'
  hardwareProtection: 'unknown' | 'software-backed' | 'hardware-backed'
  provider: string
  errorCode: string
  /** Windows Hello is part of the lock (it may still be broken: see errorCode). */
  helloConfigured: boolean
  /** Hello is ready, or could be added now. */
  helloAvailable: boolean
  passwordConfigured: boolean
  /** Wait before another password attempt is admitted; 0 = none. */
  passwordRetryAfterMs: number
  passwordFailedAttempts: number
}

/** Credential changes; every one except enable_password needs an unlocked session. */
export type ApplicationLockChangeAction =
  | 'enable_password'
  | 'add_password'
  | 'change_password'
  | 'remove_password'
  | 'add_hello'
  | 'remove_hello'
  | 'disable'

export type ApplicationLockReset = {
  status: ApplicationLockStatus
  removedAccountIds: string[]
  /** Accounts whose removal failed; their saved keys are already deleted. */
  remainingAccountIds: string[]
}

export type WeFlowLiteEntitlement = {
  productId: string
  installationId: string
  grants: Array<{ featureCode: string; value?: unknown; validUntilUnixMs: string }>
  leaseSequence: string
  policyVersion: number
  validUntilUnixMs: string
  inOfflineGrace: boolean
}

export const IPC_CHANNELS = {
  readAccountDataKey: 'weflow-lite:accounts:data-key:read',
  getBackendStatus: 'weflow-lite:system:get-backend-status',
  retryBackend: 'weflow-lite:system:retry-backend',
  getFirstLaunchNoticeStatus: 'weflow-lite:system:first-launch-notice-status',
  acceptFirstLaunchNotice: 'weflow-lite:system:first-launch-notice-accept',
  discoverAccounts: 'weflow-lite:accounts:discover',
  detectAccountDataSources: 'weflow-lite:accounts:detect-data-sources',
  chooseAccountDataDirectory: 'weflow-lite:accounts:choose-data-directory',
  importDatabaseKey: 'weflow-lite:accounts:import-database-key',
  readAccountAvatar: 'weflow-lite:accounts:read-avatar',
  acquireDatabaseKey: 'weflow-lite:accounts:acquire-database-key',
  watchDatabaseKeyAcquisition: 'weflow-lite:accounts:watch-database-key-acquisition',
  listAccounts: 'weflow-lite:accounts:list',
  selectAccount: 'weflow-lite:accounts:select',
  removeAccount: 'weflow-lite:accounts:remove',
  listConversationPage: 'weflow-lite:conversations:page',
  listContacts: 'weflow-lite:contacts:list',
  contactDirectory: 'weflow-lite:contacts:directory',
  getImageMediaStatus: 'weflow-lite:media:image-status',
  configureImageKeyAuto: 'weflow-lite:media:image-key-auto',
  configureImageKeyMemory: 'weflow-lite:media:image-key-memory',
  configureImageKeyManual: 'weflow-lite:media:image-key-manual',
  clearImageKey: 'weflow-lite:media:image-key-clear',
  startAggregateAnalysis: 'weflow-lite:analysis:aggregate-start',
  watchAggregateAnalysis: 'weflow-lite:analysis:aggregate-watch',
  cancelAggregateAnalysis: 'weflow-lite:analysis:aggregate-cancel',
  loadSavedAggregate: 'weflow-lite:analysis:aggregate-saved',
  getAnalyticsPreferences: 'weflow-lite:analysis:preferences-get',
  captureReportRegion: 'weflow-lite:analysis:report-capture',
  saveReportImages: 'weflow-lite:analysis:report-save',
  saveReportImage: 'weflow-lite:analysis:report-save-one',
  exportConversation: 'weflow-lite:conversations:export',
  chooseChatExportPath: 'weflow-lite:conversations:export-path',
  chooseChatExportDirectory: 'weflow-lite:conversations:export-directory',
  revealChatExport: 'weflow-lite:conversations:export-reveal',
  readChatExportManifest: 'weflow-lite:conversations:export-manifest',
  chatExportStats: 'weflow-lite:conversations:export-stats',
  chatExportCapabilities: 'weflow-lite:chat-export:capabilities',
  chatExportStart: 'weflow-lite:chat-export:start',
  chatExportList: 'weflow-lite:chat-export:list',
  chatExportWatch: 'weflow-lite:chat-export:watch',
  chatExportUnwatch: 'weflow-lite:chat-export:unwatch',
  chatExportCancel: 'weflow-lite:chat-export:cancel',
  chatExportSnapshot: 'weflow-lite:chat-export:snapshot',
  listChatExportSchedules: 'weflow-lite:jobs:list-chat-export-schedules',
  listChatExportRuns: 'weflow-lite:jobs:list-chat-export-runs',
  getChatExportRun: 'weflow-lite:jobs:get-chat-export-run',
  listChatExportAttempts: 'weflow-lite:jobs:list-chat-export-attempts',
  getChatExportAttempt: 'weflow-lite:jobs:get-chat-export-attempt',
  retryChatExportAttempt: 'weflow-lite:jobs:retry-chat-export-attempt',
  revealChatExportRun: 'weflow-lite:jobs:reveal-chat-export-run',
  getChatExportSchedule: 'weflow-lite:jobs:get-chat-export-schedule',
  saveChatExportSchedule: 'weflow-lite:jobs:save-chat-export-schedule',
  deleteChatExportSchedule: 'weflow-lite:jobs:delete-chat-export-schedule',
  runChatExportScheduleNow: 'weflow-lite:jobs:run-chat-export-schedule-now',
  exportRecentDiagnostics: DIAGNOSTIC_IPC_CHANNELS.exportRecentDiagnostics,
  reportRendererFailure: 'weflow-lite:log:renderer-failure',
  rendererReady: 'weflow-lite:window:renderer-ready',
  beginConversationPresentation: 'weflow-lite:window:begin-conversation-presentation',
  reportConversationPresentation: 'weflow-lite:window:report-conversation-presentation',
  reportAppearance: 'weflow-lite:window:report-appearance',
  windowChromeControl: 'weflow-lite:window-chrome:control',
  windowChromeState: 'weflow-lite:window-chrome:state',
  windowChromeSetup: 'weflow-lite:window-chrome:setup',
  windowChromeChanged: 'weflow-lite:window-chrome:changed',
  getApplicationLockStatus: 'weflow-lite:security:application-lock-status',
  unlockApplication: 'weflow-lite:security:application-unlock',
  resetApplicationLock: 'weflow-lite:security:application-lock-reset',
  getCapabilities: 'weflow-lite:license:capabilities'
} as const

/** Push signal for live refresh; carries no path or content. */

export type WeFlowLiteBridge = {
  integration: import('./integration').IntegrationBridge
  windowChrome?: WindowChromeBridge
  chatExport?: ChatExportBridge
  system: {
    getBackendStatus(): Promise<BackendStatus>
    retryBackend(): Promise<BackendStatus>
    getFirstLaunchNoticeStatus?(): Promise<import('./first-launch-notice').FirstLaunchNoticeStatus>
    acceptFirstLaunchNotice?(): Promise<import('./first-launch-notice').FirstLaunchNoticeStatus>
    exportRecentDiagnostics(anchor: import('./diagnostic-export').DiagnosticExportAnchor): Promise<import('./diagnostic-export').DiagnosticExportResult>
    reportRendererFailure(notice?:import('./diagnostic-export').RendererFailureNotice): void
    rendererReady?(): Promise<void>
    beginConversationPresentation?(ticket: number, action: number): Promise<boolean>
    reportConversationPresentation?(ticket: number, action?: number, elapsedMs?: number): Promise<boolean>
    reportAppearance?(theme: 'light' | 'dark'): Promise<void>
  }
  license: {
    capabilities(): Promise<WeFlowLiteEntitlement | null>
  }
  security: {
    getApplicationLockStatus(): Promise<ApplicationLockStatus>
    unlockApplication(password?: string): Promise<ApplicationLockStatus>
    resetApplicationLock(): Promise<ApplicationLockReset>
  }
  accounts: {
    readDataKey(request: AccountDataKeyRequest): Promise<AccountDataKey>
    detectDataSources?(): Promise<AccountDataSourceDetection>
    chooseDatabaseDirectory?(): Promise<AccountDirectorySelection>
    discover(sourceLocationId: string): Promise<WeFlowLiteAccount[]>
    importDatabaseKey(accountId: string, databaseKeyHex: string): Promise<WeFlowLiteAccount>
    acquireDatabaseKey(accountId: string, processId: number, mode?: DatabaseKeyAcquisitionMode, timeoutSeconds?: number): Promise<DatabaseKeyAcquisition>
    watchDatabaseKeyAcquisition(accountId: string, afterEventSeq?: number): Promise<DatabaseKeyAcquisitionWatch>
    readAccountAvatar(url: string): Promise<string>
    list(): Promise<WeFlowLiteAccount[]>
    select(accountId: string): Promise<WeFlowLiteAccount>
    remove(accountId: string): Promise<{ removed: boolean; selectedAccountId: string }>
  }
  conversations: {
    chooseExportDirectory(): Promise<string | null>
    revealExport(path: string): Promise<void>
    readExportManifest(path: string): Promise<ChatExportManifest>
    page(accountId: string, options?: { pageSize?: number; cursor?: string }): Promise<WeFlowLiteConversationPage>
    export(accountId: string, conversationId: string, format: string, destinationPath: string, includeMedia?: boolean, range?: { startTimeUnixMs?: string; endTimeUnixMs?: string }): Promise<{ destinationPath: string; format: string; itemCount: number; mediaManifestPath?: string; mediaIncluded?: number; mediaFailed?: number }>
    exportStats?(accountId: string, conversationIds: string[], options?: { refresh?: boolean }): Promise<ChatExportStatsResult>
  }
  jobs: {
    listChatExportSchedules(request: ChatScheduleList): Promise<ChatScheduleListResult>
    listChatExportRuns(request: { accountId: string; scheduleId: string; limit: number }): Promise<{ records: ChatExportRunRecord[]; truncated: boolean }>
    getChatExportRun(request: { accountId: string; runId: string }): Promise<ChatExportRunRecord>
    listChatExportAttempts(request: { accountId: string; scheduleId: string; limit: number }): Promise<{ records: ChatExportAttemptRecord[]; truncated: boolean }>
    getChatExportAttempt(request: { accountId: string; attemptId: string }): Promise<ChatExportAttemptRecord>
    retryChatExportAttempt(request: { accountId: string; attemptId: string; expectedRevision: string }): Promise<ChatExportAttemptRecord>
    revealChatExportRun(request: { accountId: string; runId: string }): Promise<{ requested: true }>
    getChatExportSchedule(request: ChatScheduleId): Promise<ChatExportSchedulePlan>
    saveChatExportSchedule(request: ChatScheduleSave): Promise<ChatExportSchedulePlan>
    deleteChatExportSchedule(request: ChatScheduleCas): Promise<{ accountId: string; scheduleId: string; deleted: true }>
    runChatExportScheduleNow(request: ChatScheduleCas): Promise<ChatScheduleRunResult>
  }
  data: {
    contactDirectory(accountId: string, options: import('./contact-directory').ContactDirectoryOptions): Promise<import('./contact-directory').ContactDirectoryPage>
    contacts(accountId: string, query?: string, pageSize?: number, offset?: number): Promise<WeFlowLiteContact[]>
  }
  analysis?: {
    aggregate?: {
      start(accountId: string, request: import('./aggregate-analysis').WeFlowLiteAggregateRequest): Promise<import('./aggregate-analysis').WeFlowLiteAggregateStarted>
      watch(analysisId: string): Promise<import('./aggregate-analysis').WeFlowLiteAggregateSnapshot>
      cancel(analysisId: string): Promise<boolean>
      /** The last completed result for exactly this request, kept across restarts; null when there is none. */
      saved?(accountId: string, request: import('./aggregate-analysis').WeFlowLiteAggregateRequest): Promise<import('./aggregate-analysis').WeFlowLiteSavedAggregate | null>
    }
    preferences?: {
      get(accountId: string): Promise<import('./aggregate-analysis').AnalyticsPreferences>
      /** Rejects with ANALYTICS_PREFERENCES_CONFLICT when `revision` is stale. */
    }
    reportExport?: {
      /** PNG bytes of a region of the calling window, or of the record window named `target` (CSS pixels, must be on screen). */
      capture(rect: import('./aggregate-analysis').ReportCaptureRect, target?: string): Promise<Uint8Array>
      /** Asks for a parent folder, creates `folderName` inside it and writes the PNGs; saved=false when the user cancels. */
      save(folderName: string, files: readonly import('./aggregate-analysis').ReportImageFile[]): Promise<{ saved: boolean; directory?: string }>
      /** 聊天海报: one PNG through a Save As dialog over the calling window or `target`; saved=false when the user cancels. */
      saveOne?(file: import('./aggregate-analysis').ReportImageFile, target?: string): Promise<{ saved: boolean; fileName?: string }>
      /** 我的足迹 export: one UTF-8 `.csv` or `.json` through a Save As dialog; saved=false when the user cancels. */
      saveText?(file: import('./aggregate-analysis').ReportImageFile, target?: string): Promise<{ saved: boolean; fileName?: string }>
    }
  }
  media: {
    getImageStatus(accountId: string, verifySample?: boolean): Promise<ImageMediaStatus>
    configureImageKeyAuto(accountId: string): Promise<ImageMediaStatus>
    configureImageKeyMemory(accountId: string): Promise<ImageMediaStatus>
    configureImageKeyManual(accountId: string, xorKey: number, aesKeyHex: string): Promise<ImageMediaStatus>
    clearImageKey(accountId: string): Promise<ImageMediaStatus>
  }
}
