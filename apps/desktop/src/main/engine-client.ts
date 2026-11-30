import { readBatchedChatExportStats } from './chat-export-stats-batch'
import { IntegrationError } from './integration-policy'
import type { IntegrationIdentity } from './integration-service'
import { diagnosticResult } from './diagnostic-event'
import { contactDirectoryOptions, type ContactDirectoryPage } from '../shared/contact-directory'
import { isProtectionFailure } from './joint-protection'
import { launchLiteRuntime, type DirectLiteRuntime, type RuntimeInitialization } from './lite-runtime-service'
import { contactDirectoryFromWire } from './contact-directory-wire'
import {
  CHAT_EXPORT_READ_TIMEOUT_MS, chatExportAccountId,
  chatExportCapabilitiesFromWire, chatExportJobId, chatExportJobRequest, chatExportSnapshotFromWire,
  chatExportStatsRequest
} from './chat-export-v2-wire'
import type { ChatExportCapabilities, ChatExportJobSnapshot, ChatExportStatsResult } from '../shared/chat-export-v2'
import { chatExportHistoryList, chatExportHistoryId, chatExportHistoryRecord, chatExportHistoryRecords } from './chat-export-history-wire'
import { chatExportAttemptId, chatExportAttemptRetry, chatExportAttemptRecord, chatExportAttemptRecords } from './chat-export-attempt-wire'
import { parseChatScheduleList, parseChatScheduleId, parseChatScheduleCas, parseChatScheduleSave, mapChatSchedulePlan, mapChatScheduleList, mapChatScheduleRun, mapChatScheduleDelete } from './chat-export-schedule-wire'
import { aggregateAnalysisId, aggregateSnapshotFromWire, aggregateStartedFromWire, aggregateStartRequest } from './aggregate-analysis-wire'
import type { WeFlowLiteAggregateSnapshot, WeFlowLiteAggregateStarted } from '../shared/aggregate-analysis'
import { EngineRequestQueue, engineRequestPriority, engineRequestBlocksStatus, reportExportDeadline, REPORT_EXPORT_RPC_TIMEOUT_MS, type EngineRequestPriority } from './engine-request-queue'
import { validateExportRange, requireExportRangeSupport } from '../shared/export-range'
import { conversationPageRequest, conversationPageResponse } from './conversation-page'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { app } from 'electron'
import { prepareRuntimeEnvironment, runtimeEnvironment } from './runtime-config'
import { engineExitCode, engineExitDiagnostic, engineSpawnFailureCode, engineStartupStderr, LITE_NATIVE_LAUNCHER, LITE_RUNTIME_STARTUP_TIMEOUT, packagedHostEnvironment, recoverableRuntimeSetup, runtimeFileFailureCode, runtimePreparationCode, runtimeStartupError } from './runtime-startup'
import { observeStartupAttempt, STARTUP_DETAIL_ENV, type StartupObservation } from './startup-diagnostics'
import { EngineClientFrame, EngineServerFrame } from '@weflow-lite/protocol/alpha/transport/v1/desktop_engine'
import type { ExportConversationResponse, GetCapabilitiesResponse } from '@weflow-lite/protocol/alpha/engine/v1/engine'
import { ImageKeyConfigureMode } from '@weflow-lite/protocol/alpha/engine/v1/engine'
import { KeyAcquisitionMode } from '@weflow-lite/protocol/alpha/key/v1/key'
import { accountDataKeyRequest, accountDataKeyResponse, type AccountDataKey, type AccountDataKeyRequest } from '../shared/account-data-key'
import { ApplicationLockAvailability, ApplicationLockHardwareProtection, type ApplicationLockStatus as WireApplicationLockStatus } from '@weflow-lite/protocol/alpha/security/v1/security'
import type { WeFlowLiteAccount, WeFlowLiteContact, WeFlowLiteEntitlement, ApplicationLockReset, ApplicationLockStatus, BackendStatus, DatabaseKeyAcquisition, DatabaseKeyAcquisitionMode, DatabaseKeyAcquisitionWatch, ImageMediaStatus } from '../shared/bridge'
import {
  encodeLengthDelimitedFrame,
  LengthDelimitedFrameDecoder
} from './length-delimited-framing'

// The Engine answers its hello only after it has started the Native/security
// hosts and reopened the selected account (Vault host, SQLCipher, a 5 s busy
// wait). A cold boot with on-access scanning can exceed the 5 s request default;
// an Engine that fails still exits and is reported at once.
const ENGINE_STARTUP_TIMEOUT_MS = 180_000
const LITE_STARTUP_BUDGET_MS = 120_000
const ENGINE_STOP_GRACE_MS = 1500
const ENGINE_PROTECTION_DRAIN_MS = 75_000

/**
 * macOS may wait for the installation prompt and the run prompt before the
 * capture window opens. The Engine allows the same extra time (600 s), and this
 * request timeout stays above the Engine's outer deadline, so the desktop never
 * gives up first.
 */
export function databaseKeyRuntimeAllowanceMs(platform: NodeJS.Platform): number {
  return platform === 'darwin' ? 600_000 : 0
}

export interface PinnedEngineRuntime {
  workspaceRoot: string
  binRoot: string
  environment: NodeJS.ProcessEnv
}

export class EngineClient {
  constructor(
    private readonly pinnedRuntime?: PinnedEngineRuntime,
    private readonly mediaCacheDirectory?: () => string,
    private readonly initializationProgress?: (phase: RuntimeInitialization) => void
  ) {
    if (pinnedRuntime) {
      if (!isAbsolute(pinnedRuntime.workspaceRoot) || !isAbsolute(pinnedRuntime.binRoot)) throw Error('ENGINE_RUNTIME_PATH_INVALID')
      this.pinnedRuntime = { ...pinnedRuntime, environment: { ...pinnedRuntime.environment } }
    }
  }
  protectionFailure?: (code: string) => void
  private mediaCacheRoot = ''
  /** Set by Main: always-on image-key diagnostic trail (no key bytes). */
  imageKeyDiagnostics: { record(message: string): void; recordEngineOutput(chunk: Buffer | string): void } = {
    record: () => undefined,
    recordEngineOutput: () => undefined
  }
  /** Set by Main: the Engine's own output and exits, for the opt-in run log. */
  diagnosticOutput: (chunk: Buffer | string) => void = () => undefined
  diagnosticEvent: (event: import('./diagnostic-event.ts').DiagnosticEvent) => void = () => undefined
  startupDetailsEnabled: () => boolean = () => false
  diagnosticState: (operation: string, response: unknown) => void = () => undefined
  /** Cached state only: support export must not start or query an unhealthy Engine. */
  diagnosticSnapshot() {
    const queue = this.requests.snapshot()
    const connected = Boolean(this.child && this.child.exitCode === null && this.child.signalCode === null)
    return { state: this.startPromise ? 'starting' : connected ? this.status.state : 'unavailable', connected,
      generation: this.processEpoch, processId: this.child?.pid, code: this.status.errorCode, maintenanceOnly: false,
      pendingRequests: queue.pendingRequests + (queue.blockingRequestId === undefined ? 0 : 1),
      captures: 0, cachedTextConnections: 0 }
  }
  getMediaCacheRoot(): string { return this.child ? this.mediaCacheRoot : '' }
  private artifactRoot = ''
  getArtifactRoot(): string { return this.child ? this.artifactRoot : '' }
  private exportTimeRangeSupported = false
  /** Hello lists frames 121-125: the Engine runs v2 export jobs. */
  private chatExportJobsSupported = false
  private integrationMethodIds: readonly number[] = []
  private child: ChildProcessWithoutNullStreams | null = null
  private stopOperation: { done: Promise<void>; expedite: () => void } | null = null
  private readonly requestedStops = new WeakSet<ChildProcessWithoutNullStreams>()
  private processEpoch = 0
  private startupAttempt = 0

  private advanceProcessGeneration(): void {
    this.processEpoch++
  }
  private decoder = new LengthDelimitedFrameDecoder()
  private startPromise: Promise<BackendStatus> | null = null
  private startupAbort: AbortController | null = null
  private runtimeObserver: AbortController | null = null
  private nextRequestId = 1n
  private readonly requests = new EngineRequestQueue<EngineServerFrame>()
  private protectionFailureCode: string | undefined

  private status: BackendStatus = { state: 'unavailable', components: [] }

  blockForProtection(code: string): void {
    if (this.protectionFailureCode) return
    this.protectionFailureCode = code
    this.status = { state: 'unavailable', components: [], errorCode: code }
    this.rejectPending(new Error(code))
  }

  async start(): Promise<BackendStatus> {
    if (this.protectionFailureCode) return this.status
    if (this.startPromise) return this.startPromise
    if (this.child) return this.status
    const controller = new AbortController()
    const timer = this.pinnedRuntime ? undefined : setTimeout(
      () => {
        if (!this.protectionFailureCode) controller.abort(new Error(LITE_RUNTIME_STARTUP_TIMEOUT))
      }, LITE_STARTUP_BUDGET_MS
    )
    this.startupAbort = controller
    const startup = observeStartupAttempt(this.diagnosticEvent, ++this.startupAttempt, controller.signal, undefined,
      !this.pinnedRuntime && this.startupDetailsEnabled())
    const finish = startup.begin('startup_attempt', controller.signal)
    const operation = this.startOnce(controller.signal, startup)
    this.startPromise = operation
    try {
      const status = await operation
      finish(status.state === 'ready' ? 'completed' : 'failed', status.errorCode)
      return status
    } catch (error) {
      finish('failed', error)
      throw error
    } finally {
      clearTimeout(timer)
      if (this.status.state !== 'ready' && !this.protectionFailureCode) controller.abort()
      if (this.startPromise === operation) {
        this.startPromise = null
        this.startupAbort = null
      }
    }
  }

  private async startOnce(signal: AbortSignal, startup: StartupObservation): Promise<BackendStatus> {
    const workspace = this.pinnedRuntime?.workspaceRoot ?? resolve(app.getAppPath(), '../..')
    const resources = app.isPackaged ? process.resourcesPath : resolve(app.getAppPath(), 'resources', 'runtime')
    const runtimeController = this.pinnedRuntime ? undefined : (this.runtimeObserver = new AbortController())
    const runtimeSignal = runtimeController ? AbortSignal.any([signal, runtimeController.signal]) : signal
    let ready = false
    try {
      await this.startRuntime(workspace, resources, signal, runtimeSignal, runtimeController, startup)
      signal.throwIfAborted()
      ready = this.status.state === 'ready'
      return this.status
    } catch (error) {
      if (this.protectionFailureCode) return this.status
      if (signal.aborted) {
        if (signal.reason instanceof Error && signal.reason.message === LITE_RUNTIME_STARTUP_TIMEOUT) {
          this.status = { state: 'unavailable', components: [], errorCode: LITE_RUNTIME_STARTUP_TIMEOUT }
        }
        return this.status
      }
      const message = error instanceof Error ? error.message : ''
      const errorCode = runtimeFileFailureCode(error) ??
        (isProtectionFailure(message) || recoverableRuntimeSetup(message) || /^ENGINE_[A-Z_]+$/.test(message)
          ? message : 'ENGINE_START_FAILED')
      if (isProtectionFailure(errorCode)) this.protectionFailure?.(errorCode)
      return this.status = { state: 'unavailable', components: [], errorCode }
    } finally {
      if (!ready && !this.protectionFailureCode && runtimeController) {
        runtimeController.abort()
        if (this.runtimeObserver === runtimeController) this.runtimeObserver = null
      }
    }
  }

  private async startRuntime(
    workspace: string,
    resources: string,
    signal: AbortSignal,
    runtimeSignal: AbortSignal,
    runtimeController: AbortController | undefined,
    startup: StartupObservation
  ): Promise<BackendStatus> {
    const inherited = this.pinnedRuntime?.environment ?? Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('ALPHA_'))
    )
    const nativeHost = this.pinnedRuntime ? resolve(this.pinnedRuntime.binRoot, 'alpha-data-host.exe') : ''
    const childEnvironment = runtimeEnvironment(
      workspace,
      nativeHost,
      app.getPath('userData'),
      this.pinnedRuntime ? packagedHostEnvironment(nativeHost, inherited) : inherited
    )
    if (this.pinnedRuntime) {
      const bin = this.pinnedRuntime.binRoot
      Object.assign(childEnvironment, {
        ALPHA_NATIVE_LIBRARY_PATH: resolve(bin, 'alpha_native.dll'),
        ALPHA_WCDB_LIBRARY_PATH: resolve(bin, 'alpha_sqlcipher_readonly.dll'),
        ALPHA_XKEY_HELPER_PATH: resolve(bin, 'alpha_xkey_helper.exe'),
        ALPHA_XKEY_LEGACY_LIBRARY_PATH: resolve(bin, 'alpha_xkey.dll'),
        ALPHA_FFMPEG_PATH: resolve(bin, 'ffmpeg.exe'),
        ALPHA_NATIVE_VAULT_KEY_PROVIDER: 'dpapi',
        ALPHA_WORKER_SUPERVISOR: '0',
        ALPHA_FUNCTION_DIAGNOSTICS: '1'
      })
      const executable = resolve(bin, 'alpha-engine.exe')
      const startupError = runtimeStartupError(executable, childEnvironment)
      if (startupError) return this.status = { state: 'unavailable', components: [], errorCode: startupError }
    }
    if (startup.detailEnabled) childEnvironment[STARTUP_DETAIL_ENV] = '1'
    if (this.mediaCacheDirectory) childEnvironment.ALPHA_MEDIA_CACHE_ROOT = this.mediaCacheDirectory()
    this.mediaCacheRoot = childEnvironment.ALPHA_MEDIA_CACHE_ROOT ?? ''
    try { await prepareRuntimeEnvironment(childEnvironment) }
    catch (error) {
      if (this.protectionFailureCode) return this.status
      return this.status = { state: 'unavailable', components: [], errorCode: runtimePreparationCode(error) }
    }
    if (signal.aborted || this.protectionFailureCode) return this.status
    this.artifactRoot = childEnvironment.ALPHA_ARTIFACT_DIR ?? ''

    let runtime: DirectLiteRuntime | undefined
    let child: ChildProcessWithoutNullStreams
    let helloReady = false
    const startupStderr = engineStartupStderr(startup.remember)
    let resolveExit: (failure: string) => void = () => undefined
    const exited = new Promise<string>(done => { resolveExit = done })
    let generation = 0
    const isCurrent = () => !runtimeSignal.aborted &&
      (!runtimeController || this.runtimeObserver === runtimeController) &&
      this.child === child && this.processEpoch === generation

    if (this.pinnedRuntime) {
      child = spawn(resolve(this.pinnedRuntime.binRoot, LITE_NATIVE_LAUNCHER), ['--engine'], {
        cwd: workspace,
        env: childEnvironment,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      })
    } else {
      runtime = await launchLiteRuntime(resources, {
        cwd: workspace,
        env: childEnvironment,
        signal: runtimeSignal,
        progress: this.initializationProgress,
        startup
      }, {
        exited: () => {
          if (!helloReady || !isCurrent() || this.protectionFailureCode) return
          const wasReady = this.status.state === 'ready'
          this.status = { state: 'unavailable', components: [] }
          if (wasReady) this.rejectPending(new Error('ENGINE_STOPPED'))
        },
        failed: (code, diagnosticCode) => {
          if (helloReady && code === 'ENGINE_STOPPED') return
          startup.remember(diagnosticCode ?? code)
          if (!isCurrent() || this.protectionFailureCode) return
          this.status = { state: 'unavailable', components: [], errorCode: code }
          if (isProtectionFailure(code) && this.protectionFailure) this.protectionFailure(code)
          else void this.stop('protection').catch(() => undefined)
        }
      })
      child = runtime.child
    }

    this.child = child
    this.advanceProcessGeneration()
    generation = this.processEpoch
    this.decoder = new LengthDelimitedFrameDecoder()
    child.stdout.on('data', (chunk: Buffer) => this.onData(child, chunk))
    child.stdout.once('end', () => this.onEnd(child))
    child.stderr.on('data', (chunk: Buffer) => {
      if (!helloReady) startupStderr.push(chunk.toString())
      this.diagnosticOutput(chunk)
      this.imageKeyDiagnostics.recordEngineOutput(chunk)
    })
    const exitFailure = (code: number | null, signalName: NodeJS.Signals | null) =>
      startupStderr.codes.runtime ?? startupStderr.codes.data ?? startupStderr.codes.ordinary ?? engineExitCode(code, signalName)
    child.once('close', (code, signalName) => {
      if (!helloReady) startupStderr.finish()
      if (this.child === child) this.failAll(new Error(exitFailure(code, signalName)))
      this.diagnosticEvent(engineExitDiagnostic(code, signalName, helloReady, this.requestedStops.has(child), startupStderr.codes.first))
      this.diagnosticOutput(`alpha-engine exited (${signalName ?? code ?? 'unknown'})\n`)
      resolveExit(exitFailure(code, signalName))
      if (runtimeController && this.runtimeObserver === runtimeController) {
        runtimeController.abort()
        this.runtimeObserver = null
      }
    })
    child.once('error', (error: NodeJS.ErrnoException) => {
      this.diagnosticOutput(`alpha-engine spawn failed (${error.code ?? 'unknown'})\n`)
      resolveExit(engineSpawnFailureCode(error))
      if (this.child === child) this.failAll(new Error(engineSpawnFailureCode(error)))
    })

    const abortStartup = () => {
      if (this.child !== child) return
      this.child = null
      this.requestedStops.add(child)
      this.advanceProcessGeneration()
      this.rejectPending(new Error('ENGINE_STOPPED'))
      if (!child.killed) child.kill()
    }
    signal.addEventListener('abort', abortStartup, { once: true })
    let startedHello: ReturnType<StartupObservation['begin']> | undefined
    try {
      if (runtime) {
        await runtime.ready
        await runtime.settleExit()
        if (this.protectionFailureCode) return this.status
        signal.throwIfAborted()
        runtime.assertReady()
      }
      startedHello = startup.begin('startup_engine_hello', signal)
      const finishHello = startedHello
      const hello = this.call({
        requestId: this.nextRequestId++,
        hello: {
          protocol: { major: 1, minor: 0 },
          desktopVersion: app.getVersion(),
          desktopBuildId: `weflow-lite-desktop/${app.getVersion()}`,
          clientNonce: randomBytes(16),
          bootstrapProof: new Uint8Array()
        }
      }, ENGINE_STARTUP_TIMEOUT_MS)
      void hello.then(response => {
        if (this.child !== child || this.processEpoch !== generation) return
        if (response.error) finishHello('failed', response.error.code)
        else if (response.hello) finishHello('completed')
        else finishHello('failed', 'ENGINE_HELLO_MISSING')
      }, () => { /* Read the drained startup cause below. */ })
      const response = await hello
      if (runtime) await runtime.settleExit()
      signal.throwIfAborted()
      if (response.error) throw new Error(response.error.code)
      if (!response.hello) throw new Error('ENGINE_HELLO_MISSING')
      if (this.protectionFailureCode || this.child !== child || this.processEpoch !== generation) return this.status
      runtime?.assertReady()
      this.exportTimeRangeSupported = response.hello.supportsExportTimeRange
      this.chatExportJobsSupported = [121, 122, 123, 124, 125].every(id => response.hello!.supportedMethodIds.includes(id))
      this.integrationMethodIds = [...response.hello!.supportedMethodIds]
      helloReady = true
      this.status = {
        state: 'ready',
        components: response.hello.components.map((component) => ({
          component: component.component,
          version: component.version,
          buildId: component.buildId,
          protocol: `${component.protocolMajor}.${component.protocolMinor}`
        }))
      }
      // Preserve the existing public marker's meaning for package acceptance.
      runtime?.reportReady()
    } catch (error) {
      if (this.protectionFailureCode) return this.status
      if (signal.aborted) {
        abortStartup()
        signal.throwIfAborted()
      }
      // stdout usually ends before 'exit' arrives; give the exit status a
      // moment so the result names the cause instead of ENGINE_TRANSPORT_EOF.
      const ended = this.child !== child || child.stdout.readableEnded
      const exitCode = ended ? await Promise.race([exited, new Promise<undefined>(done => setTimeout(done, 2000))]) : undefined
      if (this.protectionFailureCode) return this.status
      const startError = new Error(startupStderr.codes.runtime ?? exitCode ?? (error instanceof Error ? error.message : 'ENGINE_START_FAILED'))
      startedHello?.('failed', startError)
      if (this.child === child) this.failAll(startError)
      else if (this.status.state !== 'ready' && !this.child) this.status = { state: 'unavailable', components: [], errorCode: startError.message }
      if (!child.killed) child.kill()
    } finally {
      startedHello?.('failed', this.status.errorCode)
      signal.removeEventListener('abort', abortStartup)
    }
    return this.status
  }

  getStatus(): BackendStatus {
    return this.status
  }

  async getApplicationLockStatus(deadline?: number): Promise<ApplicationLockStatus> {
    await this.start()
    const request = { requestId: this.nextRequestId++, getApplicationLockStatus: {} }
    const frame = deadline === undefined ? await this.call(request) : await this.callReportExport(request, deadline)
    if (frame.error) throw new Error(frame.error.code)
    if (!frame.getApplicationLockStatus?.status) throw new Error('APP_LOCK_STATUS_MISSING')
    return mapApplicationLockStatus(frame.getApplicationLockStatus.status)
  }

  async unlockApplication(ownerWindowHandle: bigint): Promise<ApplicationLockStatus> {
    await this.start()
    const frame = await this.call({ requestId: this.nextRequestId++, unlockApplication: { ownerWindowHandle, password: new Uint8Array() } })
    if (frame.error) throw new Error(frame.error.code)
    if (!frame.unlockApplication?.status) throw new Error('APP_LOCK_STATUS_MISSING')
    return mapApplicationLockStatus(frame.unlockApplication.status)
  }

  /** Password bytes (UTF-8, NFC) are zeroed here once the frame is answered. */
  async unlockApplicationWithPassword(password: Uint8Array): Promise<ApplicationLockStatus> {
    try {
      if (password.length === 0) throw new Error('APP_LOCK_PASSWORD_INCORRECT')
      await this.start()
      const frame = await this.call({ requestId: this.nextRequestId++, unlockApplication: { ownerWindowHandle: 0n, password } })
      if (frame.error) throw new Error(frame.error.code)
      if (!frame.unlockApplication?.status) throw new Error('APP_LOCK_STATUS_MISSING')
      return mapApplicationLockStatus(frame.unlockApplication.status)
    } finally {
      password.fill(0)
    }
  }

  async resetApplicationLock(): Promise<ApplicationLockReset> {
    await this.start()
    const frame = await this.call({
      requestId: this.nextRequestId++,
      resetApplicationLock: { confirmation: 'RESET_APPLICATION_LOCK' }
    })
    if (frame.error) throw new Error(frame.error.code)
    const reset = frame.resetApplicationLock
    if (!reset?.status) throw new Error('APP_LOCK_STATUS_MISSING')
    return {
      status: mapApplicationLockStatus(reset.status),
      removedAccountIds: [...reset.removedAccountIds],
      remainingAccountIds: [...reset.remainingAccountIds]
    }
  }

  async getImageMediaStatus(accountId: string, verifySample = true): Promise<ImageMediaStatus> {
    const normalized = accountId.trim()
    if (!normalized) throw new Error('IMAGE_MEDIA_REQUEST_INVALID')
    await this.start()
    const frame = await this.call({
      requestId: this.nextRequestId++,
      getImageMediaStatus: { accountId: normalized, verifySample }
    }, 30_000)
    if (frame.error) throw new Error(frame.error.code)
    if (!frame.getImageMediaStatus?.status) throw new Error('IMAGE_MEDIA_STATUS_MISSING')
    return mapImageMediaStatus(frame.getImageMediaStatus.status)
  }

  async configureImageKeyAuto(accountId: string): Promise<ImageMediaStatus> {
    return this.configureImageKey(accountId, ImageKeyConfigureMode.IMAGE_KEY_CONFIGURE_MODE_AUTO, 0, new Uint8Array())
  }

  async configureImageKeyMemory(accountId: string): Promise<ImageMediaStatus> {
    return this.configureImageKey(accountId, ImageKeyConfigureMode.IMAGE_KEY_CONFIGURE_MODE_MEMORY, 0, new Uint8Array())
  }

  async configureImageKeyManual(accountId: string, xorKey: number, aesKeyHex: string): Promise<ImageMediaStatus> {
    const normalized = accountId.trim()
    const keyText = aesKeyHex.trim()
    if (!normalized || !Number.isInteger(xorKey) || xorKey < 0 || xorKey > 255 || !/^[0-9a-fA-F]{32}$/.test(keyText)) {
      throw new Error('IMAGE_KEY_REQUEST_INVALID')
    }
    const key = new Uint8Array(16)
    try {
      for (let index = 0; index < key.length; index += 1) {
        key[index] = Number.parseInt(keyText.slice(index * 2, index * 2 + 2), 16)
      }
      return await this.configureImageKey(
        normalized,
        ImageKeyConfigureMode.IMAGE_KEY_CONFIGURE_MODE_MANUAL,
        xorKey,
        key
      )
    } finally {
      key.fill(0)
      aesKeyHex = ''
    }
  }

  async clearImageKey(accountId: string): Promise<ImageMediaStatus> {
    const normalized = accountId.trim()
    if (!normalized) throw new Error('IMAGE_MEDIA_REQUEST_INVALID')
    await this.start()
    const frame = await this.call({
      requestId: this.nextRequestId++,
      clearImageKey: { accountId: normalized }
    }, 30_000)
    if (frame.error) throw new Error(frame.error.code)
    if (!frame.clearImageKey?.status) throw new Error('IMAGE_MEDIA_STATUS_MISSING')
    return mapImageMediaStatus(frame.clearImageKey.status)
  }

  /** Progress of the latest acquisition for an account. Answered while the acquisition runs. */
  async watchDatabaseKeyAcquisition(accountId: string, afterEventSeq = 0): Promise<DatabaseKeyAcquisitionWatch> {
    const trimmed = accountId.trim()
    if (!trimmed || trimmed.length > 128 || !Number.isSafeInteger(afterEventSeq) || afterEventSeq < 0) {
      throw new Error('DATABASE_KEY_ACQUISITION_REQUEST_INVALID')
    }
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      watchDatabaseKeyAcquisition: { accountId: trimmed, afterEventSeq: BigInt(afterEventSeq) }
    }, 5_000)
    if (response.error) throw new Error(response.error.code)
    const watched = response.watchDatabaseKeyAcquisition
    if (!watched) throw new Error('DATABASE_KEY_ACQUISITION_RESPONSE_INVALID')
    return {
      active: watched.active,
      lastEventSeq: Number(watched.lastEventSeq),
      events: watched.events.map(event => ({
        eventSeq: Number(event.eventSeq),
        phase: event.phase,
        completedSteps: event.completedSteps,
        totalSteps: event.totalSteps,
        messageKey: event.messageKey,
        terminal: event.terminal,
        errorCode: event.errorCode
      }))
    }
  }

  private async configureImageKey(
    accountId: string,
    mode: ImageKeyConfigureMode,
    xorKey: number,
    aesKey: Uint8Array
  ): Promise<ImageMediaStatus> {
    const modeLabel = mode === ImageKeyConfigureMode.IMAGE_KEY_CONFIGURE_MODE_AUTO ? 'auto' : 'manual'
    const started = Date.now()
    this.imageKeyDiagnostics.record(`configure start mode=${modeLabel} account=${accountId.trim()}`)
    await this.start()
    let frame
    try {
      frame = await this.call({
        requestId: this.nextRequestId++,
        configureImageKey: { accountId: accountId.trim(), mode, xorKey, aesKey }
      }, 190_000)
    } catch (error) {
      this.imageKeyDiagnostics.record(`configure failed mode=${modeLabel} error=${error instanceof Error ? error.message : String(error)} elapsed_ms=${Date.now() - started}`)
      throw error
    }
    if (frame.error) {
      this.imageKeyDiagnostics.record(`configure failed mode=${modeLabel} error=${frame.error.code} elapsed_ms=${Date.now() - started}`)
      throw new Error(frame.error.code)
    }
    if (!frame.configureImageKey?.status) {
      this.imageKeyDiagnostics.record(`configure failed mode=${modeLabel} error=IMAGE_MEDIA_STATUS_MISSING elapsed_ms=${Date.now() - started}`)
      throw new Error('IMAGE_MEDIA_STATUS_MISSING')
    }
    const evidence = frame.configureImageKey.evidence
    this.imageKeyDiagnostics.record(`configure ok mode=${modeLabel} provider=${evidence?.provider ?? ''} templates=${evidence?.templatesChecked ?? 0} matching=${evidence?.matchingTemplates ?? 0} elapsed_ms=${Date.now() - started}`)
    return mapImageMediaStatus(frame.configureImageKey.status)
  }

  async getCapabilities(): Promise<WeFlowLiteEntitlement | null> {
    await this.start()
    const frame = await this.call({ requestId: this.nextRequestId++, getCapabilities: {} })
    if (frame.error) throw new Error(frame.error.code)
    const response: GetCapabilitiesResponse | undefined = frame.getCapabilities
    return response?.entitlements ? mapEntitlement(response.entitlements) : null
  }

  async listAccounts(): Promise<WeFlowLiteAccount[]> {
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      listAccounts: {}
    })
    if (response.error) throw new Error(response.error.code)
    return (response.listAccounts?.accounts ?? []).map(mapAccount)
  }

  async discoverAccounts(sourceLocationId: string): Promise<WeFlowLiteAccount[]> {
    const trimmed = sourceLocationId.trim()
    if (!trimmed) throw new Error('SOURCE_LOCATION_ID_REQUIRED')
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      discoverAccounts: { sourceLocation: trimmed }
    })
    if (response.error) throw new Error(response.error.code)
    return (response.discoverAccounts?.accounts ?? []).map(mapAccount)
  }

  async readAccountDataKey(raw: AccountDataKeyRequest): Promise<AccountDataKey> {
    const request = accountDataKeyRequest(raw)
    await this.start()
    const frame = await this.call({ requestId: this.nextRequestId++, readAccountDataKey: { ...request, accountGeneration: BigInt(request.accountGeneration) } })
    if (frame.error) throw new Error(frame.error.code)
    const response = frame.readAccountDataKey
    if (!response) throw new Error('ACCOUNT_DATA_KEY_RESPONSE_MISSING')
    return accountDataKeyResponse({ ...response, accountGeneration: response.accountGeneration.toString() }, request)
  }

  async importDatabaseKey(accountId: string, databaseKeyHex: string): Promise<WeFlowLiteAccount> {
    const trimmedAccount = accountId.trim()
    const trimmedKey = databaseKeyHex.trim()
    if (!trimmedAccount || !/^[0-9a-fA-F]{64}$/.test(trimmedKey)) throw new Error('DATABASE_KEY_INVALID')
    const key = new Uint8Array(32)
    try {
      for (let index = 0; index < key.length; index += 1) {
        key[index] = Number.parseInt(trimmedKey.slice(index * 2, index * 2 + 2), 16)
      }
      await this.start()
      const response = await this.call({
        requestId: this.nextRequestId++,
        importDatabaseKey: { accountId: trimmedAccount, databaseKey: key }
      })
      if (response.error) throw new Error(response.error.code)
      if (!response.importDatabaseKey?.account) throw new Error('ACCOUNT_RESPONSE_MISSING')
      return mapAccount(response.importDatabaseKey.account)
    } finally {
      key.fill(0)
    }
  }

  async acquireDatabaseKey(
    accountId: string,
    processId: number,
    mode: DatabaseKeyAcquisitionMode = 'auto',
    timeoutSeconds = 180
  ): Promise<DatabaseKeyAcquisition> {
    const trimmed = accountId.trim()
    const modes: Record<DatabaseKeyAcquisitionMode, KeyAcquisitionMode> = {
      auto: KeyAcquisitionMode.KEY_ACQUISITION_MODE_AUTO,
      'memory-scan': KeyAcquisitionMode.KEY_ACQUISITION_MODE_MEMORY_SCAN,
      'runtime-capture': KeyAcquisitionMode.KEY_ACQUISITION_MODE_RUNTIME_CAPTURE
    }
    if (!trimmed
      || !Number.isSafeInteger(processId)
      // processId 0 = auto-discover the running WeChat process.
      || processId < 0
      || processId > 0xffff_ffff
      || !Number.isSafeInteger(timeoutSeconds)
      || timeoutSeconds < 1
      || timeoutSeconds > 900
      || !(mode in modes)) {
      throw new Error('DATABASE_KEY_ACQUISITION_REQUEST_INVALID')
    }
    await this.start()
    // Key acquisition runs a memory scan plus PBKDF2 verification inside the
    // engine; the default 5s frame timeout would abort while the scan is
    // still progressing. Budget the acquisition window plus IPC slack.
    const response = await this.call({
      requestId: this.nextRequestId++,
      acquireDatabaseKey: {
        accountId: trimmed,
        processId,
        mode: modes[mode],
        timeoutSeconds
      }
    }, timeoutSeconds * 1000 + 30_000 + databaseKeyRuntimeAllowanceMs(process.platform))
    if (response.error) throw new Error(response.error.code)
    const acquired = response.acquireDatabaseKey
    if (!acquired?.account || !acquired.evidence) throw new Error('ACCOUNT_RESPONSE_MISSING')
    return {
      account: mapAccount(acquired.account),
      evidence: {
        provider: acquired.evidence.provider,
        locatorKind: acquired.evidence.locatorKind,
        targetFingerprintHex: Buffer.from(acquired.evidence.targetFingerprint).toString('hex'),
        databaseProbeSucceeded: acquired.evidence.databaseProbeSucceeded
      }
    }
  }

  async selectAccount(accountId: string): Promise<WeFlowLiteAccount> {
    const trimmed = accountId.trim()
    if (!trimmed) throw new Error('ACCOUNT_ID_REQUIRED')
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      selectAccount: { accountId: trimmed }
    })
    if (response.error) throw new Error(response.error.code)
    if (!response.selectAccount?.account) throw new Error('ACCOUNT_RESPONSE_MISSING')
    return mapAccount(response.selectAccount.account)
  }

  async removeAccount(accountId: string, allowUnfinished = false): Promise<{ removed: boolean; selectedAccountId: string; confirmationRequired: boolean; pendingOperations: number; recoveryRetained: boolean }> {
    const trimmed = accountId.trim()
    if (!trimmed) throw new Error('ACCOUNT_ID_REQUIRED')
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      removeAccount: { accountId: trimmed, allowUnfinished }
    })
    if (response.error) throw new Error(response.error.code)
    if (!response.removeAccount) throw new Error('ACCOUNT_RESPONSE_MISSING')
    return {
      removed: response.removeAccount.removed,
      selectedAccountId: response.removeAccount.selectedAccountId,
      confirmationRequired: response.removeAccount.confirmationRequired,
      pendingOperations: response.removeAccount.pendingOperations,
      recoveryRetained: response.removeAccount.recoveryRetained
    }
  }

  async listConversationPage(accountId: unknown, options: unknown = {}) {
    const request = conversationPageRequest(accountId, options)
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      listConversations: request
    }, 30_000)
    if (response.error) throw new Error(response.error.code)
    return conversationPageResponse(response.listConversations, request.accountId, request.page.cursor, request.page.pageSize)
  }

  async contactDirectory(accountId: string, value: unknown): Promise<ContactDirectoryPage> {
    if (!accountId.trim()) throw new Error('CONTACT_DIRECTORY_ACCOUNT_INVALID')
    const options = contactDirectoryOptions(value)
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      listContacts: { accountId: accountId.trim(), query: options.query, limit: options.limit,
        offset: options.offset, ascending: true, directory: { categories: options.categories } }
    }, 30_000)
    if (response.error) throw new Error(response.error.code)
    return contactDirectoryFromWire(response.listContacts?.response?.directory)
  }

  /** Export-center counts by category and first/last message time, at most 100 ids a call. */
  async chatExportStats(accountId: unknown, conversationIds: unknown, options?: unknown): Promise<ChatExportStatsResult> {
    const request = chatExportStatsRequest(accountId, conversationIds, options)
    await this.start()
    const child = this.child
    return readBatchedChatExportStats(request, {
      scope: async () => {
        if (this.child !== child) throw Error('ENGINE_STOPPED')
        const rows = (await this.listAccounts()).filter(account => account.id === request.accountId)
        if (this.child !== child) throw Error('ENGINE_STOPPED')
        if (rows.length !== 1 || rows[0].handleState !== 'open') throw Error('ACCOUNT_HANDLE_NOT_OPEN')
        return `${rows[0].handleGeneration}:${rows[0].activeHandleGeneration}`
      },
      read: async (batch, timeoutMs) => {
        const response = await this.call({ requestId: this.nextRequestId++, getChatExportStats: batch }, timeoutMs)
        if (response.error) throw new Error(response.error.code)
        return response.getChatExportStats
      }
    })
  }

  async chatExportCapabilities(): Promise<ChatExportCapabilities | null> {
    await this.start()
    if (!this.chatExportJobsSupported) return null
    const response = await this.call({ requestId: this.nextRequestId++, getChatExportCapabilities: {} }, CHAT_EXPORT_READ_TIMEOUT_MS)
    if (response.error) throw new Error(response.error.code)
    return chatExportCapabilitiesFromWire(response.getChatExportCapabilities)
  }

  /** Readable times use the desktop's current offset from UTC. */
  async startChatExport(raw: unknown, deadline = reportExportDeadline()): Promise<{ jobId: string }> {
    const request = chatExportJobRequest(raw, -new Date().getTimezoneOffset())
    await this.start()
    if (!this.chatExportJobsSupported) throw new Error('CHAT_EXPORT_UNSUPPORTED')
    const response = await this.callReportExport({ requestId: this.nextRequestId++, startChatExport: request }, deadline)
    if (response.error) throw new Error(response.error.code)
    const jobId = response.startChatExport?.jobId
    if (!jobId) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
    return { jobId }
  }

  /** Running jobs, then the latest finished ones of the account. */
  async listChatExports(accountId: unknown, deadline = reportExportDeadline()): Promise<ChatExportJobSnapshot[]> {
    const id = chatExportAccountId(accountId)
    await this.start()
    if (!this.chatExportJobsSupported) return []
    const response = await this.callReportExport({ requestId: this.nextRequestId++, listChatExports: { accountId: id } }, deadline)
    if (response.error) throw new Error(response.error.code)
    if (!response.listChatExports) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
    return response.listChatExports.jobs.map(snapshot => chatExportSnapshotFromWire(snapshot))
  }

  async watchChatExport(jobId: unknown, deadline = reportExportDeadline()): Promise<ChatExportJobSnapshot> {
    const id = chatExportJobId(jobId)
    await this.start()
    if (!this.chatExportJobsSupported) throw new Error('CHAT_EXPORT_UNSUPPORTED')
    const response = await this.callReportExport({ requestId: this.nextRequestId++, watchChatExport: { jobId: id } }, deadline)
    if (response.error) throw new Error(response.error.code)
    return chatExportSnapshotFromWire(response.watchChatExport)
  }

  async cancelChatExport(jobId: unknown): Promise<boolean> {
    const id = chatExportJobId(jobId)
    await this.start()
    if (!this.chatExportJobsSupported) throw new Error('CHAT_EXPORT_UNSUPPORTED')
    const response = await this.call({ requestId: this.nextRequestId++, cancelChatExport: { jobId: id } }, CHAT_EXPORT_READ_TIMEOUT_MS)
    if (response.error) throw new Error(response.error.code)
    return response.cancelChatExport !== undefined
  }

  async listContacts(accountId: string, query = '', pageSize = 100, offset = 0): Promise<WeFlowLiteContact[]> {
    await this.start()
    const response = await this.call({
      requestId: this.nextRequestId++,
      listContacts: {
        accountId: accountId.trim(),
        query: query.trim(),
        limit: Math.max(1, Math.min(1000, pageSize)),
        offset: Math.max(0, Math.min(2_000_000_000, offset)),
        ascending: true
      }
    })
    if (response.error) throw new Error(response.error.code)
    return (response.listContacts?.response?.items ?? []).map((item) => ({
      username: item.username,
      displayName: item.displayName,
      alias: item.alias,
      remark: item.remark,
      nickname: item.nickname,
      avatarRef: item.avatarRef,
      remoteAvatarRef: item.remoteAvatarRef,
      localType: item.localType,
      flags: item.flags.toString(),
      sourceTable: item.sourceTable,
      fields: item.fields.map((field) => ({ name: field.name, value: field.value, valueKind: field.valueKind, truncated: field.truncated }))
    }))
  }

  async exportConversation(accountId: string, conversationId: string, format: string, destinationPath: string, includeMedia = false, rawRange: unknown = {}): Promise<ExportConversationResponse> {
    const range = validateExportRange(rawRange)
    await this.start()
    requireExportRangeSupport(range, this.exportTimeRangeSupported)
    const response = await this.call({
      requestId: this.nextRequestId++,
      exportConversation: { accountId, conversationId, format, destinationPath, includeMedia, startTimeUnixMs: range.startTimeUnixMs ? BigInt(range.startTimeUnixMs) : undefined, endTimeUnixMs: range.endTimeUnixMs ? BigInt(range.endTimeUnixMs) : undefined }
    }, 150_000)
    if (response.error) throw new Error(response.error.code)
    if (!response.exportConversation) throw new Error('EXPORT_RESPONSE_MISSING')
    return response.exportConversation
  }

  async listChatExportSchedules(raw: unknown) {
    const input = parseChatScheduleList(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, listChatExportSchedules: input })
    if (response.error) throw new Error(response.error.code)
    return mapChatScheduleList(response.listChatExportSchedules, input)
  }

  async listChatExportRuns(raw: unknown) {
    const input = chatExportHistoryList(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, listChatExportRuns: input })
    if (response.error) throw new Error(response.error.code)
    return chatExportHistoryRecords(response.listChatExportRuns, input)
  }

  async getChatExportRun(raw: unknown) {
    const input = chatExportHistoryId(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, getChatExportRun: input })
    if (response.error) throw new Error(response.error.code)
    return chatExportHistoryRecord(response.getChatExportRun, input.accountId, input.runId)
  }

  async listChatExportAttempts(raw: unknown) {
    const input = chatExportHistoryList(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, listChatExportAttempts: input })
    if (response.error) throw new Error(response.error.code)
    return chatExportAttemptRecords(response.listChatExportAttempts, input)
  }

  async getChatExportAttempt(raw: unknown) {
    const input = chatExportAttemptId(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, getChatExportAttempt: input })
    if (response.error) throw new Error(response.error.code)
    return chatExportAttemptRecord(response.getChatExportAttempt, input.accountId, input.attemptId)
  }

  async retryChatExportAttempt(raw: unknown) {
    const input = chatExportAttemptRetry(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, retryChatExportAttempt: input })
    if (response.error) throw new Error(response.error.code)
    return chatExportAttemptRecord(response.retryChatExportAttempt, input.accountId, input.attemptId)
  }

  async getChatExportSchedule(raw: unknown) {
    const input = parseChatScheduleId(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, getChatExportSchedule: input })
    if (response.error) throw new Error(response.error.code)
    return mapChatSchedulePlan(response.getChatExportSchedule, input.accountId, input.scheduleId)
  }

  async saveChatExportSchedule(raw: unknown) {
    const input = parseChatScheduleSave(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, saveChatExportSchedule: input })
    if (response.error) throw new Error(response.error.code)
    return mapChatSchedulePlan(response.saveChatExportSchedule, input.plan!.accountId, input.plan!.scheduleId)
  }

  async deleteChatExportSchedule(raw: unknown) {
    const input = parseChatScheduleCas(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, deleteChatExportSchedule: input })
    if (response.error) throw new Error(response.error.code)
    return mapChatScheduleDelete(response.deleteChatExportSchedule, input)
  }

  async runChatExportScheduleNow(raw: unknown) {
    const input = parseChatScheduleCas(raw)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, runChatExportScheduleNow: input })
    if (response.error) throw new Error(response.error.code)
    return mapChatScheduleRun(response.runChatExportScheduleNow, input)
  }

  async startAggregateAnalysis(accountId: unknown, request: unknown, deadline = reportExportDeadline()): Promise<WeFlowLiteAggregateStarted> {
    const wire = aggregateStartRequest(accountId, request)
    if (![1, 3, 4].includes(wire.scope)) throw new Error('AGGREGATE_SCOPE_UNSUPPORTED')
    await this.start()
    // Start only lists the scope and checks eligibility; each Watch then
    // aggregates one bounded batch, so chat requests interleave between frames.
    const response = await this.callReportExport({ requestId: this.nextRequestId++, startAggregateAnalysis: wire }, deadline)
    if (response.error) throw new Error(response.error.code)
    return aggregateStartedFromWire(response.startAggregateAnalysis)
  }

  /** The snapshot, and with a completed one the report JSON exactly as Engine sent it (Main keeps it). */
  async watchAggregateAnalysis(analysisId: unknown, deadline = reportExportDeadline()): Promise<{ snapshot: WeFlowLiteAggregateSnapshot; reportJson: Uint8Array | null }> {
    const id = aggregateAnalysisId(analysisId)
    await this.start()
    // One Watch runs at least one native batch, and a native call may use its
    // full 60 s deadline on a cold account; leave transport margin above that.
    const response = await this.callReportExport({ requestId: this.nextRequestId++, watchAggregateAnalysis: { analysisId: id } }, deadline)
    if (response.error) throw new Error(response.error.code)
    const snapshot = aggregateSnapshotFromWire(response.watchAggregateAnalysis, id)
    return { snapshot, reportJson: snapshot.state === 'completed' ? response.watchAggregateAnalysis!.reportJson : null }
  }

  async cancelAggregateAnalysis(analysisId: unknown): Promise<boolean> {
    const id = aggregateAnalysisId(analysisId)
    await this.start()
    const response = await this.call({ requestId: this.nextRequestId++, cancelAggregateAnalysis: { analysisId: id } }, 10_000)
    if (response.error) throw new Error(response.error.code)
    if (!response.cancelAggregateAnalysis) throw new Error('ANALYSIS_RESPONSE_MISSING')
    return response.cancelAggregateAnalysis.canceled
  }

  async stop(reason: 'normal' | 'protection' = 'normal'): Promise<void> {
    if (this.stopOperation) {
      if (reason === 'normal') this.stopOperation.expedite()
      return this.stopOperation.done
    }
    if (this.status.state === 'ready') this.status = { state: 'unavailable', components: [] }
    const protectedChild = reason === 'protection' ? this.child : null
    if (protectedChild) this.child = null
    this.startupAbort?.abort()
    this.runtimeObserver?.abort()
    this.runtimeObserver = null
    const child = protectedChild ?? this.child
    this.child = null
    if (!child) {
      await this.startPromise?.catch(() => undefined)
      return
    }
    this.requestedStops.add(child)
    this.advanceProcessGeneration()
    this.rejectPending(new Error('ENGINE_STOPPED'))
    let expedite: () => void = () => undefined
    const done = new Promise<void>((resolveStop) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let settled = false
      let deadline = Date.now() + (reason === 'protection' ? ENGINE_PROTECTION_DRAIN_MS : ENGINE_STOP_GRACE_MS)
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        child.removeListener('exit', finish)
        resolveStop()
      }
      const force = () => {
        if (!child.killed) child.kill()
        finish()
      }
      child.once('exit', finish)
      if (child.exitCode !== null || child.signalCode !== null) {
        finish()
        return
      }
      timer = setTimeout(force, deadline - Date.now())
      expedite = () => {
        if (settled) return
        const earlier = Date.now() + ENGINE_STOP_GRACE_MS
        if (earlier >= deadline) return
        deadline = earlier
        clearTimeout(timer)
        timer = setTimeout(force, deadline - Date.now())
      }
    })
    const operation = this.stopOperation = { done, expedite }
    child.stdin.end()
    try {
      await done
    } finally {
      if (this.stopOperation === operation) this.stopOperation = null
    }
  }

  integrationSupports(ids: readonly number[]): boolean {
    return this.status.state === 'ready' && ids.every(id => this.integrationMethodIds.includes(id))
  }

  /** Closed local integration surface. The grant is checked adjacent to the actual queued write. */
  async dispatchIntegrationFrame(request: Omit<EngineClientFrame, 'requestId'> & { integration?: IntegrationIdentity }, check: () => void): Promise<EngineServerFrame> {
    const allowed = new Set(['listAccounts', 'listConversations', 'listMessages', 'searchMessages', 'listContacts',
      'getChatExportCapabilities', 'startChatExport', 'watchChatExport', 'cancelChatExport'])
    const management = new Set(['createIntegrationApplication', 'listIntegrationApplications', 'authenticateIntegrationApplication', 'revokeIntegrationApplication'])
    const { integration, ...operation } = request
    const operations = Object.keys(operation).filter(key => operation[key as keyof typeof operation] != null)
    if (operations.length !== 1 || !(integration ? allowed.has(operations[0]) : management.has(operations[0]) || ['listAccounts', 'cancelChatExport', 'watchChatExport'].includes(operations[0]))) throw Error('ENGINE_BRIDGE_OPERATION_DENIED')
    check()
    if (!this.integrationSupports([150, 151, 152, 153, 154])) throw new IntegrationError('INTEGRATION_RUNTIME_REQUIRED', 409)
    if (this.status.state !== 'ready') throw Error('ENGINE_NOT_STARTED')
    const frame: EngineClientFrame = integration
      ? { callIntegration: { ...operation, ...integration }, requestId: this.nextRequestId++ }
      : { ...operation, requestId: this.nextRequestId++ }
    const response = await this.call(frame, 60_000, check, 'normal')
    if (response.error) {
      const rawCode = response.error.code.replace(/^INTEGRATION_/, '')
      const code = rawCode === 'AUTHORIZATION_DENIED' ? 'AUTHORIZATION_REVOKED' : rawCode === 'INVALID' ? 'INVALID_ARGUMENTS' : rawCode === 'APP_LOCKED' ? 'APPLICATION_LOCKED' : rawCode
      const statuses: Record<string, number> = { UNAUTHORIZED: 401, AUTHORIZATION_REVOKED: 401, APPLICATION_NOT_FOUND: 404,
        APPLICATION_LOCKED: 423, SCOPE_DENIED: 403, CONVERSATION_DENIED: 403, TIME_RANGE_DENIED: 403,
        ACCOUNT_NOT_ACTIVE: 409, ACCOUNT_CONTEXT_CHANGED: 409, INVALID_ARGUMENTS: 400, APPLICATION_LIMIT: 429,
        STORAGE_UNAVAILABLE: 503, CAPABILITY_UNAVAILABLE: 409 }
      throw new IntegrationError(code in statuses ? code : 'BACKEND_UNAVAILABLE', statuses[code] ?? 503)
    }
    // The caller retains a newly created export identity before post-admission checks,
    // so cancellation racing a successful start can always cancel that exact job.
    if (integration) {
      if (!response.callIntegration) throw new IntegrationError('BACKEND_RESPONSE_INVALID', 502)
      return { ...response.callIntegration, requestId: response.requestId }
    }
    return response
  }

  async dispatchAgentFrame(bytes: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
    const frame = EngineClientFrame.decode(bytes)
    const allowed = new Set(['listAccounts', 'getDataRevision', 'listConversations', 'listMessages', 'locateMessage',
      'getConversationDayCounts', 'searchMessages', 'listContacts', 'getContactProfile',
      'startAggregateAnalysis', 'watchAggregateAnalysis', 'cancelAggregateAnalysis'])
    const operations = Object.keys(frame).filter(key => key !== 'requestId' && frame[key as keyof EngineClientFrame] != null)
    if (operations.length !== 1 || !allowed.has(operations[0])) throw Error('ENGINE_BRIDGE_OPERATION_DENIED')
    if (signal.aborted || this.status.state !== 'ready') throw Error('AGENT_ENGINE_NOT_READY')
    const operation = frame[operations[0] as keyof EngineClientFrame]
    if (typeof operation === 'object' && operation && 'accountId' in operation) {
      const selected = (await this.listAccounts()).find(account => account.selected && account.state !== 'disabled')
      if (!selected || selected.id !== operation.accountId) throw Error('AGENT_CHAT_CONTEXT_CHANGED')
    }
    const requestId = frame.requestId
    frame.requestId = this.nextRequestId++
    const validate = () => { if (signal.aborted) throw Error('ENGINE_REQUEST_ABORTED') }
    validate()
    const pending = this.call(frame, 35_000, validate, 'normal')
    const abort = () => this.requests.abort(frame.requestId)
    signal.addEventListener('abort', abort, { once: true })
    try {
      const response = await pending
      validate()
      return EngineServerFrame.encode({ ...response, requestId }).finish()
    } finally { signal.removeEventListener('abort', abort) }
  }

  private callReportExport(frame: EngineClientFrame, deadline: number): Promise<EngineServerFrame> {
    return this.call(frame, REPORT_EXPORT_RPC_TIMEOUT_MS, undefined, undefined, deadline)
  }

  private call(frame: EngineClientFrame, timeoutMs = 5000, beforeSend?: () => void, priority?: EngineRequestPriority, deadline?: number): Promise<EngineServerFrame> {
    if (this.protectionFailureCode) return Promise.reject(new Error(this.protectionFailureCode))
    const started = performance.now()
    const operation = Object.keys(frame).find(key => key !== 'requestId' && key !== 'trace' && frame[key as keyof EngineClientFrame] != null) ?? 'request'
    let queueMs: number | undefined
    let sent = false
    const child = this.child
    if (!child || (!frame.hello && this.status.state !== 'ready')) return Promise.reject(new Error('ENGINE_NOT_STARTED'))
    const encoded = EngineClientFrame.encode(frame).finish()
    const payload = Buffer.from(encoded.buffer, encoded.byteOffset, encoded.byteLength)
    const encodeMs = performance.now() - started
    const priorityLane=priority??engineRequestPriority(frame),blocking=this.requests.snapshot()
    try{this.diagnosticEvent({module:'engine',operation,outcome:'started',stage:'queue',requestId:Number(frame.requestId),processId:child.pid,priority:priorityLane,...blocking})}catch{/* best effort */}
    return this.requests.enqueue(frame.requestId, () => {
      queueMs = performance.now() - started
      if (this.protectionFailureCode) throw new Error(this.protectionFailureCode)
      if (this.child !== child || (!frame.hello && this.status.state !== 'ready')) throw new Error('ENGINE_STOPPED')
      // Synchronous and adjacent to the write, after all asynchronous gates,
      // including the queue: revoked mutations must never reach the Engine.
      beforeSend?.()
      sent = true
      child.stdin.write(encodeLengthDelimitedFrame(payload), (error) => {
        if (!error || this.child !== child) return
        this.failAll(error)
        if (!child.killed) child.kill()
      })
    }, timeoutMs, priorityLane, engineRequestBlocksStatus(frame),operation,deadline).then(response => {
      try { this.diagnosticState(operation, response) } catch { /* State observation cannot change the reply. */ }
      const observed = response.error ? { outcome:'failed',code:response.error.code } : diagnosticResult((response as unknown as Record<string,unknown>)[operation])
      try { this.diagnosticEvent({ module: 'engine', operation, ...observed,
        requestId: Number(frame.requestId),processId:child.pid, durationMs: performance.now() - started, queueMs, encodeMs, timeoutMs, bytes: payload.length, stage: 'response',priority:priorityLane,...blocking }) } catch { /* best effort */ }
      return response
    }, error => {
      try { this.diagnosticEvent({ module: 'engine', operation, outcome: 'failed', code: error instanceof Error ? error.message : 'ENGINE_REQUEST_FAILED',
        requestId: Number(frame.requestId),processId:child.pid, durationMs: performance.now() - started, queueMs, encodeMs, timeoutMs, stage: queueMs === undefined ? 'queue' : sent ? 'response' : 'dispatch',priority:priorityLane,...blocking }) } catch { /* preserve request failure */ }
      throw error
    })
  }

  private onData(child: ChildProcessWithoutNullStreams, chunk: Buffer): void {
    if (this.child !== child || this.protectionFailureCode) return
    try {
      for (const payload of this.decoder.push(chunk)) {
        const frame = EngineServerFrame.decode(payload)
        if (frame.error && isProtectionFailure(frame.error.code) && this.protectionFailure) {
          // Settle in-flight calls with the terminal cause before completing shutdown.
          this.rejectPending(new Error(frame.error.code))
          this.protectionFailure(frame.error.code)
          return
        }
        this.requests.receive(frame.requestId, frame)
      }
    } catch (error) {
      const transportError = error instanceof Error ? error : new Error('ENGINE_TRANSPORT_FAILED')
      this.failAll(transportError)
      if (!child.killed) child.kill()
    }
  }

  private onEnd(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child || this.protectionFailureCode) return
    this.status = { state: 'unavailable', components: [], errorCode: 'ENGINE_TRANSPORT_EOF' }
    let failure = new Error('ENGINE_TRANSPORT_EOF')
    try {
      this.decoder.finish()
    } catch (error) {
      failure = error instanceof Error ? error : new Error('ENGINE_TRUNCATED_FRAME')
    }
    this.rejectPending(failure)
    const drain = setTimeout(() => {
      if (this.child !== child || this.protectionFailureCode) return
      this.failAll(failure)
      if (!child.killed) child.kill()
    }, 250)
    child.once('close', () => clearTimeout(drain))
  }

  private failAll(error: Error): void {
    this.rejectPending(error)
    if (this.child && isProtectionFailure(error.message)) this.protectionFailure?.(error.message)
    if (this.child) this.advanceProcessGeneration()
    this.child = null
    this.status = { state: 'unavailable', components: [], errorCode: this.protectionFailureCode ?? error.message }
  }

  private rejectPending(error: Error): void {
    this.requests.failAll(error)
  }
}

function mapApplicationLockStatus(value: WireApplicationLockStatus): ApplicationLockStatus {
  const availability = (() => {
    switch (value.availability) {
      case ApplicationLockAvailability.APPLICATION_LOCK_AVAILABILITY_UNSUPPORTED_PLATFORM: return 'unsupported-platform'
      case ApplicationLockAvailability.APPLICATION_LOCK_AVAILABILITY_PROVIDER_UNAVAILABLE: return 'provider-unavailable'
      case ApplicationLockAvailability.APPLICATION_LOCK_AVAILABILITY_NOT_PROVISIONED: return 'not-provisioned'
      case ApplicationLockAvailability.APPLICATION_LOCK_AVAILABILITY_READY: return 'ready'
      case ApplicationLockAvailability.APPLICATION_LOCK_AVAILABILITY_INCONSISTENT: return 'inconsistent'
      default: return 'unknown'
    }
  })()
  const hardwareProtection = (() => {
    switch (value.hardwareProtection) {
      case ApplicationLockHardwareProtection.APPLICATION_LOCK_HARDWARE_PROTECTION_HARDWARE_BACKED: return 'hardware-backed'
      case ApplicationLockHardwareProtection.APPLICATION_LOCK_HARDWARE_PROTECTION_SOFTWARE_BACKED: return 'software-backed'
      default: return 'unknown'
    }
  })()
  return {
    detected: value.detected,
    usable: value.usable,
    enabled: value.enabled,
    verified: value.verified,
    locked: value.locked,
    availability,
    hardwareProtection,
    provider: value.provider,
    errorCode: value.errorCode,
    helloConfigured: value.helloConfigured,
    helloAvailable: value.helloAvailable,
    passwordConfigured: value.passwordConfigured,
    passwordRetryAfterMs: Number(value.passwordRetryAfterMs),
    passwordFailedAttempts: value.passwordFailedAttempts
  }
}

function mapImageMediaStatus(value: {
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  automaticSupported: boolean
  memoryScanSupported: boolean
  provider: string
  sampleUri: string
  errorCode: string
}): ImageMediaStatus {
  return {
    detected: value.detected,
    usable: value.usable,
    enabled: value.enabled,
    verified: value.verified,
    automaticSupported: value.automaticSupported,
    memoryScanSupported: value.memoryScanSupported,
    provider: value.provider,
    sampleUri: value.sampleUri,
    errorCode: value.errorCode
  }
}

function mapEntitlement(value: {
  productId: string
  installationId: string
  grants: Array<{ featureCode: string; limit?: { integerValue?: bigint; stringValue?: string; booleanValue?: boolean; decimalValue?: number }; validUntilUnixMs: bigint }>
  leaseSequence: bigint
  policyVersion: number
  validUntilUnixMs: bigint
  inOfflineGrace: boolean
}): WeFlowLiteEntitlement {
  return {
    productId: value.productId,
    installationId: value.installationId,
    grants: value.grants.map((grant) => ({
      featureCode: grant.featureCode,
      value: grant.limit?.integerValue ?? grant.limit?.stringValue ?? grant.limit?.booleanValue ?? grant.limit?.decimalValue,
      validUntilUnixMs: grant.validUntilUnixMs.toString()
    })),
    leaseSequence: value.leaseSequence.toString(),
    policyVersion: value.policyVersion,
    validUntilUnixMs: value.validUntilUnixMs.toString(),
    inOfflineGrace: value.inOfflineGrace
  }
}

function mapAccount(account: {
  id: string
  sourceProfile: string
  dataSourcePath?: string
  removalPending?: boolean
  subjectId: string
  displayName: string
  schemaProfile: string
  state: number
  handleGeneration: bigint
  lastProbeAtUnixMs?: bigint
  lastErrorCode: string
  selected: boolean
  handleState: number
  activeHandleGeneration: bigint
  handleErrorCode: string
  capabilities: string[]
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  ready: boolean
}): WeFlowLiteAccount {
  const states = ['discovered', 'ready', 'locked', 'degraded', 'disabled'] as const
  const handleStates = ['inactive', 'waiting_for_probe', 'waiting_for_key', 'open', 'error'] as const
  return {
    id: account.id,
    sourceProfile: account.sourceProfile,
    dataSourcePath: account.dataSourcePath ?? '',
    removalPending: account.removalPending === true,
    subjectId: account.subjectId,
    displayName: account.displayName,
    schemaProfile: account.schemaProfile,
    state: states[Math.max(0, Math.min(states.length - 1, account.state - 1))] ?? 'discovered',
    handleGeneration: account.handleGeneration.toString(),
    lastProbeAtUnixMs: account.lastProbeAtUnixMs?.toString(),
    lastErrorCode: account.lastErrorCode,
    selected: account.selected,
    handleState: handleStates[Math.max(0, Math.min(handleStates.length - 1, account.handleState - 1))] ?? 'inactive',
    activeHandleGeneration: account.activeHandleGeneration.toString(),
    handleErrorCode: account.handleErrorCode,
    capabilities: [...account.capabilities],
    detected: account.detected,
    usable: account.usable,
    enabled: account.enabled,
    verified: account.verified,
    ready: account.ready
  }
}
