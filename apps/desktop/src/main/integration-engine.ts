import type { EngineClient } from './engine-client.ts'
import type { IntegrationBackend } from './integration-service.ts'
import type { IntegrationApplication, IntegrationOperation } from '../shared/integration.ts'
import type { IntegrationApplication as NativeApplication } from '@weflow-lite/protocol/alpha/engine/v1/integration'
import { fail, integer, type IntegrationInput } from './integration-policy.ts'
import { chatExportJobRequest } from './chat-export-v2-wire.ts'

const METHODS: Record<IntegrationOperation, number[]> = {
  'accounts.list': [12], 'conversations.list': [14], 'contacts.list': [42],
  'messages.list': [15], 'messages.search': [17], 'exports.start': [121, 122, 124, 125]
}
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const bytes = (value = '') => {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) fail('CURSOR_INVALID')
  const result = Buffer.from(value, 'base64url')
  if (result.toString('base64url') !== value) fail('CURSOR_INVALID')
  return result
}
const time = (value?: number) => value === undefined ? undefined : BigInt(value)
const nativeApplication = (value: NativeApplication | undefined): IntegrationApplication => {
  if (!value?.grant) fail('BACKEND_RESPONSE_INVALID', 502)
  const grant = value.grant
  return { id: value.id, name: grant.name, accountId: grant.accountId,
    conversationIds: grant.allConversations ? null : [...grant.conversationIds], operations: grant.operations as IntegrationOperation[],
    createdAt: integer(Number(value.createdAt), 0, Number.MAX_SAFE_INTEGER), expiresAt: integer(Number(grant.expiresAt), 1, Number.MAX_SAFE_INTEGER),
    ...(value.revokedAt === undefined ? {} : { revokedAt: integer(Number(value.revokedAt), 0, Number.MAX_SAFE_INTEGER) }),
    ...(grant.startTimeUnixMs === undefined ? {} : { startTimeUnixMs: integer(Number(grant.startTimeUnixMs), 1, Number.MAX_SAFE_INTEGER) }),
    ...(grant.endTimeUnixMs === undefined ? {} : { endTimeUnixMs: integer(Number(grant.endTimeUnixMs), 1, Number.MAX_SAFE_INTEGER) }) }
}

/** DTO projection only. All querying, parsing, decoding and export execution stay in Engine/DataHost. */
export function integrationEngine(engine: EngineClient, desktopCheck: () => void, accountEpoch: () => number): IntegrationBackend {
  return {
    supported: () => (Object.keys(METHODS) as IntegrationOperation[]).filter(op => engine.integrationSupports([150, 151, 152, 153, 154, ...METHODS[op]])),
    async applications() {
      const response = await engine.dispatchIntegrationFrame({ listIntegrationApplications: {} }, desktopCheck)
      if (!response.listIntegrationApplications) fail('BACKEND_RESPONSE_INVALID', 502)
      return response.listIntegrationApplications.applications.map(nativeApplication)
    },
    async create(draft) {
      const response = await engine.dispatchIntegrationFrame({ createIntegrationApplication: { grant: {
        name: draft.name, accountId: draft.accountId, conversationIds: draft.conversationIds ?? [], allConversations: draft.conversationIds === null,
        operations: draft.operations, expiresAt: BigInt(draft.expiresAt), startTimeUnixMs: time(draft.startTimeUnixMs), endTimeUnixMs: time(draft.endTimeUnixMs)
      } } }, desktopCheck)
      if (!response.createIntegrationApplication) fail('BACKEND_RESPONSE_INVALID', 502)
      return { application: nativeApplication(response.createIntegrationApplication.application), token: response.createIntegrationApplication.credential }
    },
    async authenticate(credential) {
      const response = await engine.dispatchIntegrationFrame({ authenticateIntegrationApplication: { credential } }, desktopCheck)
      return nativeApplication(response.authenticateIntegrationApplication?.application)
    },
    async revoke(applicationId) {
      const response = await engine.dispatchIntegrationFrame({ revokeIntegrationApplication: { applicationId } }, desktopCheck)
      if (!response.revokeIntegrationApplication?.revoked) fail('BACKEND_RESPONSE_INVALID', 502)
    },
    async admit(accountId, integration) {
      desktopCheck()
      const generation = engine.diagnosticSnapshot().generation, epoch = accountEpoch()
      const check = () => {
        desktopCheck()
        if (engine.getStatus().state !== 'ready' || engine.diagnosticSnapshot().generation !== generation || accountEpoch() !== epoch) fail('ACCOUNT_CONTEXT_CHANGED', 409)
      }
      check()
      if (integration) {
        const response = await engine.dispatchIntegrationFrame({ authenticateIntegrationApplication: { credential: integration.credential } }, check)
        const value = response.authenticateIntegrationApplication
        if (!value?.application?.grant || value.application.id !== integration.applicationId || value.application.grant.accountId !== accountId) fail('ACCOUNT_NOT_ACTIVE', 409)
        check()
        return { binding: `${generation}:${epoch}:${value.activeHandleGeneration}`, check }
      }
      // The protected compound route checks the lock and grant inside the owner.
      if (!integration && (await engine.getApplicationLockStatus()).locked) fail('APPLICATION_LOCKED', 423)
      check()
      const response = await engine.dispatchIntegrationFrame({ listAccounts: {}, integration }, check)
      const account = response.listAccounts?.accounts.find(item => item.id === accountId && item.selected && item.ready)
      if (!account) fail('ACCOUNT_NOT_ACTIVE', 409)
      check()
      return { binding: `${generation}:${epoch}:${account.activeHandleGeneration}`, check }
    },
    async query(op, accountId, input, check, integration) {
      const page = { pageSize: input.limit ?? 50, cursor: op === 'contacts.list' ? new Uint8Array() : bytes(input.cursor) }
      if (op === 'accounts.list') {
        const response = await engine.dispatchIntegrationFrame({ listAccounts: {}, integration }, check)
        if (!response.listAccounts) fail('BACKEND_RESPONSE_INVALID', 502)
        return { items: response.listAccounts.accounts.filter(account => account.id === accountId).map(account => ({ id: account.id, displayName: account.displayName, ready: account.ready })) }
      }
      if (op === 'conversations.list') {
        const response = await engine.dispatchIntegrationFrame({ listConversations: { accountId, page }, integration }, check)
        if (!response.listConversations) fail('BACKEND_RESPONSE_INVALID', 502)
        return { items: response.listConversations.items.map(item => ({ id: item.id, kind: item.kind, displayName: item.displayName })), nextCursor: encode(response.listConversations.nextCursor) }
      }
      if (op === 'contacts.list') {
        // Positional state is wrapped by an application/query/epoch-bound signed cursor.
        const offset = input.cursor ? integer(Number(input.cursor), 0, 2_000_000_000) : 0
        const response = await engine.dispatchIntegrationFrame({ listContacts: { accountId, query: input.query ?? '', limit: page.pageSize, offset, ascending: true }, integration }, check)
        const contacts = response.listContacts?.response
        if (!contacts) fail('BACKEND_RESPONSE_INVALID', 502)
        return { items: contacts.items.map(item => ({ id: item.username, displayName: item.displayName, alias: item.alias, remark: item.remark, nickname: item.nickname })),
          nextCursor: contacts.items.length === page.pageSize ? String(offset + contacts.items.length) : '' }
      }
      if (op === 'messages.list') {
        const response = await engine.dispatchIntegrationFrame({ listMessages: {
          accountId, conversationId: input.conversationId!, page, ascending: true, deferMedia: true,
          afterUnixMs: input.startTimeUnixMs === undefined ? -1n : BigInt(input.startTimeUnixMs) - 1n,
          beforeUnixMs: input.endTimeUnixMs === undefined ? undefined : BigInt(input.endTimeUnixMs) + 1n
        }, integration }, check)
        if (!response.listMessages) fail('BACKEND_RESPONSE_INVALID', 502)
        const items = response.listMessages.items
        validateMessages(items, input)
        return { items: items.map(item => ({ id: item.id, conversationId: item.conversationId, sentAtUnixMs: item.sentAtUnixMs.toString(),
          senderId: item.senderId, kind: item.kind, text: item.text, direction: item.direction, voiceTranscript: item.voiceTranscript })),
          nextCursor: encode(response.listMessages.nextCursor) }
      }
      if (op === 'messages.search') {
        const response = await engine.dispatchIntegrationFrame({ searchMessages: {
          accountId, conversationId: input.conversationId!, query: input.query!, page, ascending: true, groupByConversation: false, senderId: '',
          fromUnixMs: time(input.startTimeUnixMs), toUnixMs: time(input.endTimeUnixMs)
        }, integration }, check)
        if (!response.searchMessages) fail('BACKEND_RESPONSE_INVALID', 502)
        validateMessages(response.searchMessages.items, input)
        return { items: response.searchMessages.items.map(item => ({ id: item.id, conversationId: item.conversationId, sentAtUnixMs: item.sentAtUnixMs.toString(),
          senderId: item.senderId, text: item.text, sourceType: item.sourceType.toString(), exactIdentity: item.exactIdentity })), nextCursor: encode(response.searchMessages.nextCursor) }
      }
      return fail('CAPABILITY_UNAVAILABLE', 404)
    },
    async startExport(accountId, input, directory, check, integration) {
      const request = chatExportJobRequest({ accountId, conversationIds: input.conversationIds, format: input.format, media: input.media,
        voiceTranscripts: input.voiceTranscripts, outputDirectory: directory,
        range: { startTimeUnixMs: input.startTimeUnixMs?.toString(), endTimeUnixMs: input.endTimeUnixMs?.toString() } }, -new Date().getTimezoneOffset())
      const response = await engine.dispatchIntegrationFrame({ startChatExport: request, integration }, check)
      if (!response.startChatExport?.jobId) fail('BACKEND_RESPONSE_INVALID', 502)
      return response.startChatExport.jobId
    },
    async watchExport(jobId, check, integration) {
      const response = await engine.dispatchIntegrationFrame({ watchChatExport: { jobId }, integration }, check)
      const job = response.watchChatExport
      if (!job || job.jobId !== jobId) fail('BACKEND_RESPONSE_INVALID', 502)
      const sum = (key: 'messagesDone' | 'mediaSaved' | 'mediaFailed') => integer(job.items.reduce((total, item) => total + Number(item[key]), 0), 0, Number.MAX_SAFE_INTEGER)
      return { state: job.state, progress: { messages: sum('messagesDone'), mediaSaved: sum('mediaSaved'), mediaFailed: sum('mediaFailed') } }
    },
    async cancelExport(jobId) {
      // Cleanup retains the original native operation identity and still goes through Engine admission.
      const response = await engine.dispatchIntegrationFrame({ cancelChatExport: { jobId } }, () => {
        if (engine.getStatus().state !== 'ready') fail('BACKEND_UNAVAILABLE', 503)
      })
      if (!response.cancelChatExport) return false
      // Acknowledging a cancellation request does not establish that file writes have stopped.
      for (let attempt = 0; attempt < 40; attempt++) {
        const value = await engine.dispatchIntegrationFrame({ watchChatExport: { jobId } }, () => {
          if (engine.getStatus().state !== 'ready') fail('BACKEND_UNAVAILABLE', 503)
        })
        if (value.watchChatExport && ['completed', 'completed_with_errors', 'failed', 'canceled'].includes(value.watchChatExport.state)) return true
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      return false
    }
  }
}
function validateMessages(items: Array<{ conversationId: string; sentAtUnixMs: bigint }>, input: IntegrationInput) {
  if (items.some(item => item.conversationId !== input.conversationId
    || input.startTimeUnixMs !== undefined && item.sentAtUnixMs < BigInt(input.startTimeUnixMs)
    || input.endTimeUnixMs !== undefined && item.sentAtUnixMs > BigInt(input.endTimeUnixMs))) fail('BACKEND_SCOPE_MISMATCH', 502)
}
