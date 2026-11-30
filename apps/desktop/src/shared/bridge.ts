import { DIAGNOSTIC_IPC_CHANNELS } from './diagnostic-export.ts'
import type { WeFlowLiteMomentDetail } from './moment-display'
import type { AccountDataKey, AccountDataKeyRequest } from './account-data-key'
import type { AccountDataSourceDetection, AccountDirectorySelection } from './account-discovery'
import type { WindowChromeBridge } from './window-chrome'
import type { ChatExportRunRecord } from './chat-export-schedule'
import type { ChatExportBridge, ChatExportStatsResult } from './chat-export-v2'
import type { ChatExportManifest } from './chat-export-manifest'
import type { ChatExportAttemptRecord } from './chat-export-attempt'
import type { ChatExportSchedulePlan, ChatScheduleList, ChatScheduleId, ChatScheduleCas, ChatScheduleSave, ChatScheduleListResult, ChatScheduleRunResult } from './chat-export-schedule'
import type { OfficialScheduleRecord, OfficialScheduleList, OfficialScheduleOperation, OfficialScheduleMutation, OfficialScheduleArchive } from './official-schedule'
import type { OfficialSchedulePlan, OfficialPlanList, OfficialPlanListResult, OfficialPlanId, OfficialPlanCas, OfficialPlanSave, OfficialPlanDeleteResult, OfficialPlanRunResult } from './official-schedule-plan'
export type { WeFlowLiteMessageDisplay, WeFlowLiteEmbeddedMessage } from './message-display'

export type { WeFlowLiteMomentDetail, WeFlowLiteMomentMedia, WeFlowLiteMomentPerson, WeFlowLiteMomentComment } from './moment-display'

export type { OfficialSchedulePlan, OfficialPlanList, OfficialPlanListResult, OfficialPlanId, OfficialPlanCas, OfficialPlanSave, OfficialPlanDeleteResult, OfficialPlanRunResult } from './official-schedule-plan'
export type { OfficialScheduleRecord, OfficialScheduleList, OfficialScheduleOperation, OfficialScheduleMutation, OfficialScheduleArchive } from './official-schedule'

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
  controlledWriter?: import('./controlled-writer').ControlledWriterStatus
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
  /** WeChat do-not-disturb: groups chat_room_notify == 0, others contact.flag 0x200. */
  isMuted?: boolean
  /** From contact.db biz_info; absent for non-official or untyped accounts. */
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

export type WeFlowLiteMessageMutationOperation = 'edit_text' | 'edit_source' | 'edit_timestamp' | 'edit_fields' | 'restore_original' | 'delete_system' | 'insert_text' | 'persist_delivered_media'

export type { ResourceMaintenanceAttempt, ResourceMaintenancePending, ResourceMaintenanceReceipt, ResourceMaintenanceRequest } from './message-resource-maintenance'
export type { PendingResourceDiscovery, PendingResourceDiscoveryItem } from './pending-resource-discovery'

export type WeFlowLiteMessageMutationReceipt = {
  operationId: string
  permitId: string
  operation: WeFlowLiteMessageMutationOperation | 'unknown'
  accountId: string
  conversationId: string
  localId: string
  /** New row identity for insert_text; localId remains the existing anchor. */
  insertedLocalId?: string
  beforeSha256: string
  afterSha256: string
  affectedRows: number
  committedAtUnixMs: string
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

/** 朋友圈 posts per local day for the moments calendar; cover updates are not posts. */

/** One person with at least one post (cover updates excluded) in the moments timeline. */

/**
 * Sorted by postCount desc, then latestAtUnixMs desc, then username.
 * `totalPosts` counts every author, including any beyond the returned items;
 * `truncated` means more authors exist than were returned.
 */

export type WeFlowLiteFavorite = {
  detail?: unknown
  detailError?: string
  id: string
  type: number
  updatedAtUnixMs: string
  title: string
  description: string
  sourceId: string
  fromUsername: string
  contentXml: string
  sourceTable: string
  fields: WeFlowLiteNativeField[]
  /** Locally resolvable pictures of the content items; absent from old engines. */
  media?: import('./favorite-page').FavoriteMediaSlot[]
  /** The page carried only some of `media`; data.favoriteMediaSlots returns every slot. */
  mediaTruncated?: boolean
}

/** Engine DualReport JSON (snake_case). Besides the existing fields it carries
 * `weekday_hour_counts`: 7 × 24 counts, index 0 = Monday, bucketed in the
 * requested UTC offset (UTC when none was given). */

export type WeFlowLiteAnalysisOptions = {
  /** Minutes east of UTC used for hour/day buckets, e.g. 480 for China. */
  utcOffsetMinutes?: number
}

/** Group member joined with its contact row; strings are empty when unknown. */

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

export type WeFlowLiteTranscriptionSegment = {
  startMs: string
  endMs: string
  text: string
}

export type WeFlowLiteVoiceLocator = {
  conversationId: string
  createTime: string
  localId: number
  serverId: string
  identityCandidates?: string[]
}

export type WeFlowLiteTranscription = {
  backend: string
  language: string
  text: string
  durationMs: string
  segments: WeFlowLiteTranscriptionSegment[]
  cached: boolean
  fallbackFrom: string
  device?: 'cpu' | 'cuda' | ''
  modelId?: string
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
export type WeFlowLiteVoiceModelRequestOptions = { backend: string; modelId?: string; device?: 'cpu' | 'cuda' }

export type WeFlowLiteTranscriptionBatchItem = {
  itemId: string
  ok: boolean
  transcript?: WeFlowLiteTranscription
  errorCode: string
  errorMessage: string
}

export type WeFlowLiteJobError = {
  code: string
  category: string
  retryable: boolean
  userMessageKey: string
}

export type WeFlowLiteJobSummary = {
  jobId: string
  kind: number
  state: number
  phase: number
  latestEventSeq: string
  createdAtUnixMs: string
  updatedAtUnixMs: string
  finishedAtUnixMs: string
  error?: WeFlowLiteJobError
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

export type MaterialOfficialExportSpec = {
  accountId: string
  officialAccountId: string
  scope: 1 | 2
  selected: Array<{ sourceArticleId: string; canonicalUrl: string }>
  formats: string[]
  downloadAssets: boolean
  destinationId: string
  maxPages: number
  includeMedia: boolean
}

/** One article row from the export picker's listing preview. */

/** Save a completed export into a folder the user picked in a native dialog. */

export type MaterialOfficialExportPhase = 'preparing' | 'listing' | 'fetching' | 'paused'
  | 'rendering' | 'completed' | 'completed-with-errors' | 'failed' | 'canceled' | 'cancel-requested'
export type MaterialOfficialExportStatus = {
  operationId: string
  accountId: string
  materialBundleId: string
  spec: MaterialOfficialExportSpec
  phase: MaterialOfficialExportPhase
  pages: number
  totalItems: number
  completedItems: number
  totalBytes: string
  reasonCode: string
  job?: WeFlowLiteJobSummary
  revision: string
  updatedAtUnixMs: string
}

/**
 * First use of a capture kind downloads its signed component in the background;
 * a start answers component.downloading until this reports it finished.
 */

/** Local record outcome never changes the successful delivery result. */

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

/** The on-demand local transcription runtime; never part of the installer. */

/** A pinned model download; `unavailable` when this build's catalog has no pin for the model. */

export type WeFlowLiteVoiceModelReadiness = {
  modelId: string
  backend: string
  pathSource: 'explicit' | 'saved' | 'root' | 'none'
  directoryConfigured: boolean
  filesReady: boolean
  runtimeReady: boolean
  verified: false
  missingFiles: string[]
  errorCode?: string
  cuda?: {
    platform: string
    deviceCount: number | null
    searchPathsPrepared: boolean
    librariesFound: string[]
    verified: false
    errorCode?: string
  }
  sherpaCuda?: {
    supportedPlatform: boolean
    runtimeConfigured: boolean
    runtimeReady: boolean
    version: string
    providers: Array<'CPUExecutionProvider' | 'CUDAExecutionProvider' | 'TensorrtExecutionProvider'>
    pathSource: 'explicit' | 'saved' | 'none'
    verified: false
    errorCode?: string
  }
}

export type AgentMemoryScopeKind =
  | 'global'
  | 'account'
  | 'conversation'
  | 'official_account'
  | 'persona'
  | 'bot'

export type AgentMemoryScope =
  | { kind: 'global' }
  | {
      kind: Exclude<AgentMemoryScopeKind, 'global'>
      value: string
    }

export type AgentMemoryScopeSummary = {
  scopeId: string
  scopeKind: AgentMemoryScopeKind
  profileId: string
  messageCount: number
  createdAt: string
  updatedAt: string
}

export type AgentMemoryScopeList = {
  count: number
  scopes: AgentMemoryScopeSummary[]
}

export type AgentMemoryMutationResult = {
  operationId: string
  scopeId: string
  messagesDeleted: number
  conversationDeleted: boolean
  replayed: boolean
}

export const IPC_CHANNELS = {
  getAgentSettings: 'weflow-lite:agent-settings:get',
  updateAgentSettings: 'weflow-lite:agent-settings:update',
  listAgentModels: 'weflow-lite:agent-settings:list-models',
  refreshAgentModels: 'weflow-lite:agent-settings:refresh-models',
  getAgentQuota: 'weflow-lite:agent-settings:quota',
  saveAgentProvider: 'weflow-lite:agent-settings:save-provider',
  removeAgentProvider: 'weflow-lite:agent-settings:remove-provider',
  useAgentModel: 'weflow-lite:agent-settings:use-model',
  setAgentToolApproval: 'weflow-lite:agent-settings:set-tool-approval',
  saveAgentModelSettings: 'weflow-lite:agent-settings:save-model-settings',
  signInAgentChatGpt: 'weflow-lite:agent-settings:chatgpt-sign-in',
  signInAgentGoogle: 'weflow-lite:agent-settings:google-sign-in',
  signInAgentGeminiWeb: 'weflow-lite:agent-settings:gemini-web-sign-in',
  signInAgentGoogleWeb: 'weflow-lite:agent-settings:google-web-sign-in',
  agentSettingsChanged: 'weflow-lite:agent-settings:changed',
  signInAgentAiStudio: 'weflow-lite:agent-settings:aistudio-sign-in',
  cancelAgentGoogleSignIn: 'weflow-lite:agent-settings:google-sign-in-cancel',
  signOutAgentGoogle: 'weflow-lite:agent-settings:google-sign-out',
  cancelAgentChatGptSignIn: 'weflow-lite:agent-settings:chatgpt-cancel-sign-in',
  signOutAgentChatGpt: 'weflow-lite:agent-settings:chatgpt-sign-out',
  agentChatSession: 'weflow-lite:agent-chat:session',
  agentChatThreads: 'weflow-lite:agent-chat:threads',
  agentChatHistory: 'weflow-lite:agent-chat:history',
  agentChatCachedHistory: 'weflow-lite:agent-chat:cached-history',
  agentChatUpdateThread: 'weflow-lite:agent-chat:update-thread',
  agentChatDeleteThread: 'weflow-lite:agent-chat:delete-thread',
  agentChatBranchThread: 'weflow-lite:agent-chat:branch-thread',
  agentChatClearThreads: 'weflow-lite:agent-chat:clear-threads',
  agentChatEvents: 'weflow-lite:agent-chat:events',
  agentChatMemory: 'weflow-lite:agent-chat:memory',
  agentChatMemoryInitialize: 'weflow-lite:agent-chat:memory-initialize',
  agentChatMemoryAutoUpdate: 'weflow-lite:agent-chat:memory-auto-update',
  agentChatMemoryEnabled: 'weflow-lite:agent-chat:memory-enabled',
  agentChatMemorySave: 'weflow-lite:agent-chat:memory-save',
  agentChatMemoryDelete: 'weflow-lite:agent-chat:memory-delete',
  agentChatMemoryClear: 'weflow-lite:agent-chat:memory-clear',
  agentChatMemoryInstruct: 'weflow-lite:agent-chat:memory-instruct',
  agentChatSend: 'weflow-lite:agent-chat:send',
  agentChatPrepare: 'weflow-lite:agent-chat:prepare',
  agentChatOpenAttachment: 'weflow-lite:agent-chat:open-attachment',
  agentChatPreviewAttachment: 'weflow-lite:agent-chat:preview-attachment',
  agentChatResume: 'weflow-lite:agent-chat:resume',
  agentChatTrace: 'weflow-lite:agent-chat:trace',
  agentChatSource: 'weflow-lite:agent-chat:source',
  agentChatSourceMessage: 'weflow-lite:agent-chat:source-message',
  agentChatWorkNotes: 'weflow-lite:agent-chat:work-notes',
  agentChatReadRequest: 'weflow-lite:agent-chat:read-request',
  agentChatReadRun: 'weflow-lite:agent-chat:read-run',
  agentChatCancel: 'weflow-lite:agent-chat:cancel',
  agentChatApprovals: 'weflow-lite:agent-chat:approvals',
  agentChatInspectApproval: 'weflow-lite:agent-chat:inspect-approval',
  agentChatDecide: 'weflow-lite:agent-chat:decide',
  agentTaskCreate: 'weflow-lite:agent-task:create',
  agentTaskList: 'weflow-lite:agent-task:list',
  agentTaskGet: 'weflow-lite:agent-task:get',
  agentTaskAddGuidance: 'weflow-lite:agent-task:add-guidance',
  agentTaskTransition: 'weflow-lite:agent-task:transition',
  agentTaskArtifacts: 'weflow-lite:agent-task:artifacts',
  agentTaskArtifact: 'weflow-lite:agent-task:artifact',
  agentTaskReviseArtifact: 'weflow-lite:agent-task:revise-artifact',
  agentTaskStartAnalysis: 'weflow-lite:agent-task:start-analysis',
  agentTaskReadAnalysis: 'weflow-lite:agent-task:read-analysis',
  agentTaskAssociations: 'weflow-lite:agent-task:associations',
  agentTaskCreateAssociation: 'weflow-lite:agent-task:create-association',
  agentTaskChangeAssociation: 'weflow-lite:agent-task:change-association',
  agentTaskCreateTableArtifact: 'weflow-lite:agent-task:create-table-artifact',
  agentTaskSetBudget: 'weflow-lite:agent-task:set-budget',
  agentTaskListDelegations: 'weflow-lite:agent-task:list-delegations',
  agentTaskCreateDelegation: 'weflow-lite:agent-task:create-delegation',
  agentProductCreateObjective: 'weflow-lite:agent-product:create-objective',
  agentProductChooseWorkspaceFolder: 'weflow-lite:agent-product:choose-workspace-folder',
  agentProductListObjectives: 'weflow-lite:agent-product:list-objectives',
  agentProductGetObjective: 'weflow-lite:agent-product:get-objective',
  agentProductChangeObjectiveState: 'weflow-lite:agent-product:change-objective-state',
  agentProductChangeObjectiveGoal: 'weflow-lite:agent-product:change-objective-goal',
  agentProductRaiseObjectiveBudget: 'weflow-lite:agent-product:raise-objective-budget',
  agentProductScheduleObjectiveWake: 'weflow-lite:agent-product:schedule-objective-wake',
  agentProductGrantWorkspace: 'weflow-lite:agent-product:grant-workspace',
  agentProductListWorkspaces: 'weflow-lite:agent-product:list-workspaces',
  agentProductRevokeWorkspace: 'weflow-lite:agent-product:revoke-workspace',
  agentProductReadWorkspaceFile: 'weflow-lite:agent-product:read-workspace-file',
  agentProductListActions: 'weflow-lite:agent-product:list-actions',
  agentProductGetAction: 'weflow-lite:agent-product:get-action',
  agentProductRecalculateArtifact: 'weflow-lite:agent-product:recalculate-artifact',
  readAccountDataKey: 'weflow-lite:accounts:data-key:read',
  getBackendStatus: 'weflow-lite:system:get-backend-status',
  retryBackend: 'weflow-lite:system:retry-backend',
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
  setMainPageActive: 'weflow-lite:window:main-page-active',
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
  agentChat: import('./agent-chat').AgentChatBridge
  agentSettings: import('./agent-settings').AgentSettingsBridge
  agentTask: import('./agent-task').AgentTaskBridge
  agentProduct: import('./agent-product').AgentProductBridge
  windowChrome?: WindowChromeBridge
  chatExport?: ChatExportBridge
  system: {
    getBackendStatus(): Promise<BackendStatus>
    retryBackend(): Promise<BackendStatus>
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
