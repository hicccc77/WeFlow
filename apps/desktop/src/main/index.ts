import { installRecordWindows } from './record-window'
import { removeAccountWithConfirmation } from './account-removal'
import { createWindowChromeHost, runWindowControl, windowChromeOptions, windowChromeState } from './window-chrome'
import { createSetupWindowLayout } from './setup-window-layout'
import { readSettingsAccountDataKey } from './account-data-key'
import { ownerWindowHandle } from './owner-window-handle'
import { applicationLockPasswordBytes } from './application-lock-input'
import { DiagnosticStateStore } from './diagnostic-state'
import { exceptionDiagnostic } from '../shared/exception-diagnostic'
import { isProtectionFailure, JOINT_PROTECTION_ERROR, ProtectionLatch } from './joint-protection'
import { authorizationExceptionCode, authorizationSupportChannel } from '../shared/authorization-diagnostic'
import { AvatarReader } from './avatar-reader'
import { createAvatarFetch } from './avatar-transport'
import { revealChatExportDirectory } from './chat-export-reveal'
import { readExportManifest } from './chat-export-manifest'
import { allowOnlyClipboardWrite } from './clipboard-permission'
import { accountDirectoryDialogStart, chooseAccountDataDirectory, detectAccountDataSources } from './account-discovery'
import { captureReportRegion, saveReportImage, saveReportImages, scaleCaptureRect } from './report-export'
import { ChatExportReceipts, chatExportSaveOptions } from './chat-export-files'
import { CHAT_EXPORT_WATCH_INTERVAL_MS, chatExportJobFinished, chatExportJobId } from './chat-export-v2-wire'
import { ChatExportWatchers } from './chat-export-watch'
import { ChatExportJobTiming } from './chat-export-job-timing'
import type { ChatExportJobSnapshot } from '../shared/chat-export-v2'
import { AnalyticsPreferencesStore } from './analytics-preferences-store'
import { AggregateRunArchive, AnalyticsReportStore } from './analytics-report-store'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, screen, session, shell, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { openSplashWindow, type SplashWindow } from './splash-window'
import { MainWindowStateStore, mainWindowBounds, MIN_WINDOW_SIZE, type MainWindowState } from './window-state'
import { brandLogoFile, PRODUCT_NAME } from '../shared/brand'
import { isWindowControlAction, WINDOW_CHROME_CHANNELS } from '../shared/window-chrome'
import { IPC_CHANNELS, type DatabaseKeyAcquisitionMode } from '../shared/bridge'
import { EngineClient } from './engine-client'
import { reportExportDeadline } from './engine-request-queue'
import { STARTUP_DETAIL_ENV, withStartupDiagnostics } from './startup-diagnostics'
import { avatarReadReply } from '../shared/desktop-read-reply'
import { configureApplicationUserData } from './user-data-path'
import { AppLog, describeFailure, reportIpcFailures } from './app-log'
import { registerRendererDiagnostics } from './renderer-diagnostic'
import { ConversationPresentationTiming, type ConversationPresentationScope } from './conversation-presentation-timing'
import { ConversationExportTiming } from './conversation-export-timing'
import { diagnosticSaveOptions,registerDiagnosticExportIpc } from './diagnostic-export-ipc'
import { installDiagnosticPreload } from './diagnostic-preload'
import { diagnosticResult } from './diagnostic-event'
import { CacheDirectory } from './cache-directory'
import { MediaCachePolicy } from './media-cache-policy'
import { installIntegration } from './integration-main'
import { IntegrationError } from './integration-policy'
import { FIRST_LAUNCH_NOTICE_COPY, FIRST_LAUNCH_NOTICE_VERSION } from '../shared/first-launch-notice'

app.setName(PRODUCT_NAME)
if (process.platform === 'win32') app.setAppUserModelId('com.weflow.lite')

configureApplicationUserData(app, process.platform === 'win32' ? process.env.APPDATA : undefined)

const cacheDirectory = new CacheDirectory(app.getPath('userData'))

const firstLaunchNoticeCopyDigest = createHash('sha256')
  .update(JSON.stringify({ version: FIRST_LAUNCH_NOTICE_VERSION, copy: FIRST_LAUNCH_NOTICE_COPY }))
  .digest('hex')

const mediaCachePolicy = new MediaCachePolicy(app.getPath('userData'), () => cacheDirectory.status().directory, async () => {
  if (shutdownStarted || !engine.getMediaCacheRoot()) return true
  try {
    for (const account of await engine.listAccounts()) {
      if (account.handleState === 'open' && (await engine.listChatExports(account.id)).some(job => !chatExportJobFinished(job))) return true
    }
    return false
  } catch { return true }
}, () => new Set())

declare const __WEFLOW_LITE_VERSION__: string

const DESKTOP_PARTITION = 'persist:weflow-lite'

const windowChrome = createWindowChromeHost()

const setupWindowLayout = createSetupWindowLayout(bounds => screen.getDisplayMatching(bounds).workArea)

const dialogParent = (event: IpcMainInvokeEvent) => windowChrome.dialogParent(event.sender, BrowserWindow.getFocusedWindow()) ?? BrowserWindow.fromWebContents(event.sender)

const accountDirectoryDialogs = new Set<number>()
let accountEpoch = 0
let accountChange: Promise<unknown> = Promise.resolve()
let accountChanging = false
const conversationPresentation = new ConversationPresentationTiming(undefined, event => appLog.record(event))

function changeAccount<T>(operation: () => Promise<T>): Promise<T> {
  const result = accountChange.then(async () => {
    accountChanging = true
    accountEpoch++
    try {
      return await operation()
    } finally {
      accountEpoch++
      accountChanging = false
    }
  })
  accountChange = result.catch(() => undefined)
  return result
}

async function checkAccountDiscoveryAccess(event: IpcMainInvokeEvent): Promise<void> {
  if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || shutdownStarted) throw new Error('SOURCE_CALLER_INVALID')
  if (blocksBusinessOperations()) throw new Error('SOURCE_DISCOVERY_BLOCKED')
  const lock = await engine.getApplicationLockStatus()
  if (lock.locked) throw new Error('APP_LOCK_LOCKED')
  if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || shutdownStarted || blocksBusinessOperations()) throw new Error('SOURCE_DISCOVERY_BLOCKED')
}

const preparingRuntime = '正在准备运行环境…'
const engine = new EngineClient(undefined, () => cacheDirectory.current(), status => {
  splash?.stage(preparingRuntime, status.phase === 'unpacking' ? .58 : .72,
    status.total === undefined ? undefined : { completed: status.completed, total: status.total })
})

const diagnosticStates = new DiagnosticStateStore()

let diagnosticProtectionTripped = false

const diagnosticAppVersion = app.isPackaged ? app.getVersion() : __WEFLOW_LITE_VERSION__

const appLog = new AppLog(join(app.getPath('userData'), 'logs'), join(app.getPath('userData'), 'settings', 'app-log-v1.json'), {
  banner: `${PRODUCT_NAME} ${diagnosticAppVersion} ${process.platform}-${process.arch}`,
  onDisabled: () => { conversationPresentation.clear(); conversationExportTiming.clear(); chatExportJobTiming.clear() }
})
const conversationExportTiming = new ConversationExportTiming(event => appLog.record(event))
const chatExportJobTiming = new ChatExportJobTiming(event => appLog.record(event))

registerDiagnosticExportIpc({ipc:ipcMain,log:appLog,workerPath:join(__dirname,'diagnostic-export-worker.js'),
  snapshot:()=>captureDiagnosticState(),
  allowed:event=>!shutdownStarted&&Boolean(windowChrome.resolve(event.sender,event.senderFrame,undefined)),
  choose:async(event,fileName)=>{
    const options=diagnosticSaveOptions(fileName),parent=dialogParent(event)
    const target=parent?await dialog.showSaveDialog(parent,options):await dialog.showSaveDialog(options)
    return target.canceled||!target.filePath?null:target.filePath
  },reveal:path=>shell.showItemInFolder(path)
})

app.on('browser-window-created',(_event,window)=>{
  installDiagnosticPreload(window.webContents.session,join(__dirname,'../preload/diagnostic.js'))
  window.webContents.on('preload-error',()=>appLog.record({module:'desktop',operation:'lifecycle',outcome:'failed',stage:'startup',code:'APP_PRELOAD_FAILED'}))
})

registerRendererDiagnostics(ipcMain,event=>!shutdownStarted&&Boolean(windowChrome.resolve(event.sender,event.senderFrame,undefined)),event=>appLog.record(event))

const imageKeyDiagnostics = {
  record: (message: string) => appLog.write('keys', message),
  // Engine stderr is already collected once by diagnosticOutput.
  recordEngineOutput: (_chunk: Buffer | string) => undefined,
  flush: () => appLog.flush()
}

engine.imageKeyDiagnostics = imageKeyDiagnostics

engine.diagnosticOutput = appLog.pipe('engine')

engine.diagnosticEvent = event => appLog.record(event)
engine.startupDetailsEnabled = () => appLog.enabled && process.env[STARTUP_DETAIL_ENV] === '1'

reportIpcFailures(ipcMain, (channel, error, durationMs) => appLog.record({ module: 'desktop', operation: channel,
  outcome: 'failed', code: describeFailure(error), durationMs,...exceptionDiagnostic(error) }),
  (channel, durationMs, result) => {
    diagnosticStates.observeIpc(channel,result)
    appLog.record({ module: 'desktop', operation: channel, ...diagnosticResult(result), durationMs })
  },
  channel=>appLog.record({module:'desktop',operation:channel,outcome:'started',stage:'request'}),
  new Set([IPC_CHANNELS.beginConversationPresentation, IPC_CHANNELS.reportConversationPresentation]))

process.on('uncaughtException', error => {
  appLog.recordFatal({module:'desktop',operation:'lifecycle',outcome:'failed',stage:app.isReady()?'response':'startup',code:describeFailure(error),...exceptionDiagnostic(error)})
  appLog.write('main', `uncaught exception: ${error.stack ?? error.message}`)
  // A broken-pipe/reset on a socket write (a client or renderer that hung up
  // mid-stream) is an expected disconnect, not a program fault. Swallowing it
  // keeps the app alive instead of showing Electron's fatal error dialog;
  // registering this handler at all suppresses that default dialog, so every
  // other error is re-thrown to crash as before — genuine bugs still surface.
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'EPIPE' || code === 'ECONNRESET' || code === 'ERR_STREAM_DESTROYED') return
  if (containAuthorizationException(error)) return
  throw error
})

app.on('render-process-gone', (_event, _contents, details) => appLog.record({module:'desktop',operation:'render',outcome:'stopped',stage:'render',exitCode:details.exitCode}))

app.on('child-process-gone', (_event, details) => appLog.record({module:'system',operation:'lifecycle',outcome:'stopped',exitCode:details.exitCode}))

const protectionLatch=new ProtectionLatch(code=>{
  diagnosticProtectionTripped = true
  accountEpoch++
  // Fixed non-sensitive reason remains observable when optional app logging
  // is disabled; it never contains request contents or user identifiers.
  const failure={module:'desktop',operation:'lifecycle',outcome:'failed',stage:'shutdown',code:describeFailure(code),component:'desktop'}
  process.stderr.write(JSON.stringify({schema:'alpha.diagnostic.v1',...failure})+'\n')
  appLog.recordFatal(failure)
  engine.blockForProtection(code)
  void integration?.stop().catch(() => undefined)
  void engine.stop('protection').catch(() => undefined)
  if (startupComplete) showMainWindow()
})

engine.protectionFailure = code => protectionLatch.trip(code)

function containAuthorizationException(error:unknown): boolean {
  const code=authorizationExceptionCode(error)
  if(!code && !protectionLatch.failed)return false
  protectionLatch.trip(code??JOINT_PROTECTION_ERROR)
  return true
}

function protectionSupportChannel(channel: string, argument: unknown): boolean {
  if (channel === WINDOW_CHROME_CHANNELS.setup) return argument === false
  return authorizationSupportChannel(channel) || [
    IPC_CHANNELS.getBackendStatus, IPC_CHANNELS.windowChromeControl, IPC_CHANNELS.windowChromeState,
    IPC_CHANNELS.rendererReady, IPC_CHANNELS.reportAppearance,
    'weflow-lite:window:main-page-active', 'weflow-lite:window:respond-close'
  ].some(value => value === channel)
}
const registerIpcHandle = ipcMain.handle.bind(ipcMain)

ipcMain.handle = (channel, listener) => registerIpcHandle(channel, async (event, ...args) => {
  if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || shutdownStarted) throw new Error('DESKTOP_CALLER_INVALID')
  if (!protectionSupportChannel(channel, args[0])) protectionLatch.require()
  return listener(event, ...args)
})

const chatExportReceipts = new ChatExportReceipts()

const chatExportSenders = new WeakSet<object>()

function recordChatExportOutputs(senderId: number, snapshot: ChatExportJobSnapshot): void {
  if (snapshot.directory) chatExportReceipts.recordDirectory(senderId, snapshot.directory)
  for (const item of snapshot.items) {
    if (item.state !== 'completed') continue
    if (item.path) chatExportReceipts.record(senderId, item.path)
    if (item.mediaManifestPath) chatExportReceipts.recordManifest(senderId, item.mediaManifestPath)
  }
}

const chatExportWatchers = new ChatExportWatchers({
  watch: jobId => chatExportJobTiming.observeWatch(jobId, () => engine.watchChatExport(jobId)),
  deliver: (senderId, snapshot) => {
    const contents = webContents.fromId(senderId)
    if (!contents || contents.isDestroyed() || (snapshot.kind && snapshot.kind !== 'chat')) return false
    recordChatExportOutputs(senderId, snapshot)
    contents.send(IPC_CHANNELS.chatExportSnapshot, snapshot)
    return true
  },
  intervalMs: CHAT_EXPORT_WATCH_INTERVAL_MS,
  retryMs: 1_000
})

const chatExportJobSenders = new WeakSet<object>()

function trackChatExportJobSender(sender: WebContents): void {
  const senderId = sender.id
  if (!chatExportSenders.has(sender)) { chatExportSenders.add(sender); sender.once('destroyed', () => chatExportReceipts.clear(senderId)) }
  if (!chatExportJobSenders.has(sender)) { chatExportJobSenders.add(sender); sender.once('destroyed', () => chatExportWatchers.clear(senderId)) }
}

const avatars = new AvatarReader(createAvatarFetch(options => net.request(options)))

let mainWindow: BrowserWindow | null = null


let splash: SplashWindow | null = null

let windowStateStore: MainWindowStateStore | null = null

let lastWindowState: MainWindowState = { maximized: false }

let mainWindowRevealed = false

let mainWindowRevealing = false

let startupComplete = false

let shutdownStarted = false
let integration: ReturnType<typeof installIntegration> | undefined

let engineGateOperation: Promise<void> = Promise.resolve()

function captureDiagnosticState() {
  const backend = engine.diagnosticSnapshot()
  return diagnosticStates.snapshot({
    application: { phase: shutdownStarted ? 'stopping' : diagnosticProtectionTripped ? 'failed' : !startupComplete ? 'starting'
      : 'ready',
      version: diagnosticAppVersion, platform: process.platform, arch: process.arch, logSession: appLog.sessionId,
      packaged: app.isPackaged, loggingEnabled: appLog.enabled, lockTransition: false,
      updateGate: false, protectionTripped: diagnosticProtectionTripped },
    backend, services: { gateway: 'stopped', mediaGateway: 'stopped', httpApi: 'stopped' },
    activity: { pendingRequests: backend.pendingRequests, captures: backend.captures, cachedTextConnections: backend.cachedTextConnections, transcriptions: 0 }
  })
}

let diagnosticStateScheduled = false

function recordDiagnosticState(): void {
  if (diagnosticStateScheduled) return
  diagnosticStateScheduled = true
  queueMicrotask(() => {
    diagnosticStateScheduled = false
    try { appLog.record({module:'system',operation:'runtime_state',outcome:'completed',state:captureDiagnosticState()}) } catch { /* Export still works with missing state marked. */ }
  })
}

appLog.setStateHooks({observe:event=>{if(diagnosticStates.observeEvent(event))recordDiagnosticState()},snapshot:captureDiagnosticState})

engine.diagnosticState = (operation,response) => { diagnosticStates.observeEngine(operation,response); if(operation==='listAccounts'||/ApplicationLock$|ApplicationLockStatus$|Account$|DatabaseKey$/.test(operation))recordDiagnosticState() }

const diagnosticStateTimer = setInterval(recordDiagnosticState,30_000).unref()

app.once('will-quit',()=>clearInterval(diagnosticStateTimer))

function blocksBusinessOperations(): boolean {
  return protectionLatch.failed
}

async function reconcileEngineGate(): Promise<void> {
  engineGateOperation = engineGateOperation.catch(() => undefined).then(async () => {
    if (protectionLatch.failed) {
      return
    }
    const started=await engine.start()
    if (shutdownStarted) return
    if (protectionLatch.failed) return
    if (started.state !== 'ready' && started.errorCode && isProtectionFailure(started.errorCode)) {
      protectionLatch.trip(started.errorCode)
    }
  })
  await engineGateOperation
}

const RENDER_GRACE_MS = 6_000

const windowBackground = () => lastWindowState.theme === 'dark' ? '#191917' : '#ffffff'

function createWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow
  mainWindowRevealed = false
  mainWindowRevealing = false
  const window = new BrowserWindow({
    icon: brandLogoPath(lastWindowState.theme),
    // Where it last closed, or WeFlow's 1400 × 900 centred, within the screen.
    ...mainWindowBounds(lastWindowState.bounds, screen.getAllDisplays().map(display => display.workArea), screen.getPrimaryDisplay().workArea),
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    show: false,
    ...windowChromeOptions(process.platform),
    backgroundColor: windowBackground(), // The theme the app last reported; Renderer owns the selected theme.
    webPreferences: { partition: DESKTOP_PARTITION, preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true }
  })
  windowChrome.attach(window)
  const portalWindow = installRecordWindows(window, windowChrome, () => screen.getDisplayMatching(window.getBounds()).workArea, brandLogoPath(lastWindowState.theme))
  window.webContents.setWindowOpenHandler(({ url, frameName, features }) => {
    const popup = portalWindow(url, frameName, features)
    if (popup) return popup
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault()
  })
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) {
      accountEpoch++
      conversationPresentation.clear()
      chatExportReceipts.clear(window.webContents.id)
      chatExportWatchers.clear(window.webContents.id)
    }
  })
  // Shown once the page reports its first render (rendererReady), so it never opens blank.
  window.once('ready-to-show', () => { setTimeout(() => revealMainWindow(window), RENDER_GRACE_MS) })
  trackWindowState(window)
  window.on('closed', () => {
    accountEpoch++
    conversationPresentation.clear()
    if (mainWindow === window) mainWindow = null
  })
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
  mainWindow = window
  return window
}

function revealMainWindow(window: BrowserWindow): void {
  if (window.isDestroyed() || mainWindow !== window || mainWindowRevealed || mainWindowRevealing) return
  mainWindowRevealing = true
  const prepareMain = () => { if (lastWindowState.maximized && !setupWindowLayout.active(window)) window.maximize() }
  const opened = splash
  splash = null
  // Keep the opening card above the already painted page during one compositor crossfade.
  const settled = (revealed: boolean) => { if (mainWindow === window) { mainWindowRevealing = false; mainWindowRevealed = revealed && !window.isDestroyed() } }
  const canReveal = () => !shutdownStarted && mainWindow === window && !window.isDestroyed()
  if (opened) void opened.revealTo(window, canReveal, prepareMain).then(settled).catch(() => {
    opened.close()
    if (canReveal()) { window.setOpacity(1); window.show(); window.focus(); settled(true) }
    else settled(false)
  })
  else { prepareMain(); window.show(); window.focus(); settled(true) }
}

function trackWindowState(window: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    if (window.isDestroyed() || !mainWindowRevealed || window.isFullScreen() || setupWindowLayout.active(window)) return
    lastWindowState = { ...lastWindowState, bounds: window.getNormalBounds(), maximized: window.isMaximized() }
    void windowStateStore?.save(lastWindowState).catch(() => undefined)
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 500) }
  window.on('resize', later)
  window.on('move', later)
  window.on('maximize', later)
  window.on('unmaximize', later)
  window.on('close', save)
}

function brandLogoPath(theme: 'light' | 'dark' = 'light'): string {
  const file = brandLogoFile(theme)
  return !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    ? join(app.getAppPath(), 'src/renderer/public', file)
    : join(__dirname, '../renderer', file)
}

async function brandLogo(theme: 'light' | 'dark'): Promise<string | undefined> {
  const path = brandLogoPath(theme)
  try {
    const bytes = await readFile(path)
    return bytes.length <= 256 * 1024 ? `data:${path.endsWith('.png') ? 'image/png' : 'image/svg+xml'};base64,${bytes.toString('base64')}` : undefined
  } catch { return undefined }
}

function showMainWindow(): void {
  // Before start-up finishes the splash is showing and the IPC handlers are not all in place.
  if (shutdownStarted || !startupComplete) return
  const window = createWindow()
  // A window still loading shows itself once its page has rendered.
  if (!mainWindowRevealed) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

const primaryInstance = app.requestSingleInstanceLock()

if (!primaryInstance) app.quit()
// A window hidden in the tray comes back when WeFlow-Lite is launched again.
else app.on('second-instance', () => showMainWindow())

if (primaryInstance) app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)

  windowStateStore = new MainWindowStateStore(join(app.getPath('userData'), 'settings', 'window-state-v1.json'))

  lastWindowState = await windowStateStore.load()

  const splashTheme = lastWindowState.theme ?? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')

  const splashLogo = await brandLogo(splashTheme)
  splash = openSplashWindow({ theme: splashTheme, version: __WEFLOW_LITE_VERSION__, logo: splashLogo, icon: brandLogoPath(splashTheme) })

  if (app.isPackaged) cacheDirectory.importInstallerChoice(join(process.resourcesPath, 'cache-directory-selection.txt'))

  await cacheDirectory.applyPending().catch(() => undefined)

  await mediaCachePolicy.load().catch(() => undefined)

  const mediaCacheMaintenance = setInterval(() => { if (!shutdownStarted) void mediaCachePolicy.maintain().catch(() => undefined) }, 60_000)

  mediaCacheMaintenance.unref()

  const desktopSession = session.fromPartition(DESKTOP_PARTITION)

  allowOnlyClipboardWrite(desktopSession, contents => Boolean(mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents))

  session.defaultSession.setPermissionCheckHandler(() => false)

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))

  ipcMain.handle(IPC_CHANNELS.getBackendStatus, () => blocksBusinessOperations()
    ? { state: 'unavailable', components: [], errorCode: protectionLatch.code ?? JOINT_PROTECTION_ERROR }
    : engine.getStatus())

  ipcMain.handle(IPC_CHANNELS.retryBackend, async event => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('RUNTIME_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    return engine.start()
  })

  ipcMain.handle(IPC_CHANNELS.getFirstLaunchNoticeStatus, async event => {
    if (!isTrustedMainRendererEvent(event) || shutdownStarted) throw new Error('FIRST_LAUNCH_NOTICE_CALLER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    return engine.getFirstLaunchNoticeStatus(firstLaunchNoticeCopyDigest)
  })

  ipcMain.handle(IPC_CHANNELS.acceptFirstLaunchNotice, async event => {
    if (!isTrustedMainRendererEvent(event) || shutdownStarted) throw new Error('FIRST_LAUNCH_NOTICE_CALLER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    return engine.acceptFirstLaunchNotice(firstLaunchNoticeCopyDigest)
  })

  ipcMain.handle(WINDOW_CHROME_CHANNELS.control, (event, action: unknown, target: unknown) => {
    const window = windowChrome.resolve(event.sender, event.senderFrame, target)
    if (!window || !isWindowControlAction(action)) throw new Error('WINDOW_CONTROL_CALLER_INVALID')
    runWindowControl(window, action)
  })

  ipcMain.handle(WINDOW_CHROME_CHANNELS.state, (event, target: unknown) => {
    const window = windowChrome.resolve(event.sender, event.senderFrame, target)
    if (!window) throw new Error('WINDOW_CONTROL_CALLER_INVALID')
    return windowChromeState(window)
  })

  ipcMain.handle(WINDOW_CHROME_CHANNELS.setup, (event, active: unknown) => {
    if (!isTrustedMainRendererEvent(event) || typeof active !== 'boolean' || !mainWindow || mainWindow.isDestroyed()) throw new Error('WINDOW_SETUP_CALLER_INVALID')
    if (active) setupWindowLayout.enter(mainWindow, mainWindowRevealed ? mainWindow.isMaximized() : lastWindowState.maximized)
    else setupWindowLayout.leave(mainWindow)
  })

  ipcMain.handle(IPC_CHANNELS.rendererReady, (event) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('RENDERER_READY_CALLER_INVALID')
    if (mainWindow) revealMainWindow(mainWindow)
  })

  ipcMain.handle(IPC_CHANNELS.beginConversationPresentation, (event, ticket: unknown, action: unknown) => {
    if (!mainWindowRevealed || !mainWindow?.isVisible() || mainWindow.isMinimized()) return false
    const scope = conversationPresentationScope(event)
    return Boolean(scope && conversationPresentation.beginWarm(scope, ticket, action))
  })

  ipcMain.handle(IPC_CHANNELS.reportConversationPresentation, (event, ticket: unknown, action: unknown, elapsed: unknown) => {
    if (!mainWindowRevealed || !mainWindow?.isVisible() || mainWindow.isMinimized()) return false
    const scope = conversationPresentationScope(event)
    if (!scope) return false
    const observations = conversationPresentation.observe(scope, ticket, action, elapsed)
    if (!observations) return false
    for (const observation of observations) appLog.record(observation)
    return true
  })

  ipcMain.handle(IPC_CHANNELS.reportAppearance, (event, theme: unknown) => {
    if (!isTrustedMainRendererEvent(event) || (theme !== 'light' && theme !== 'dark')) throw new Error('APPEARANCE_CALLER_INVALID')
    if (lastWindowState.theme === theme) return
    lastWindowState = { ...lastWindowState, theme }
    mainWindow?.setBackgroundColor(windowBackground())
    void windowStateStore?.save(lastWindowState).catch(() => undefined)
  })

  ipcMain.handle(IPC_CHANNELS.getApplicationLockStatus, async (event) => {
    if (!isTrustedMainRendererEvent(event) || shutdownStarted) throw new Error('APP_LOCK_CALLER_INVALID')
    const status = await engine.getApplicationLockStatus()
    if (status.locked) accountEpoch++
    return status
  })

  ipcMain.handle(IPC_CHANNELS.unlockApplication, async (event, password: unknown) => {
    const passwordBytes = applicationLockPasswordBytes(password)
    accountEpoch++
    try {
      return passwordBytes.length
        ? await engine.unlockApplicationWithPassword(passwordBytes)
        : await engine.unlockApplication(ownerWindowHandle(dialogParent(event)))
    } finally {
      passwordBytes.fill(0)
      accountEpoch++
    }
  })

  ipcMain.handle(IPC_CHANNELS.resetApplicationLock, async (event) => {
    return changeAccount(async () => {
      if (!isTrustedMainRendererEvent(event) || shutdownStarted || blocksBusinessOperations()) throw new Error('APP_LOCK_CALLER_INVALID')
      const result = await engine.resetApplicationLock()
      for (const accountId of result.removedAccountIds) {
        aggregateRuns.forgetAccount(accountId)
        await analyticsReports.removeAccount(accountId).catch(() => undefined)
      }
      return result
    })
  })

  ipcMain.handle(IPC_CHANNELS.getCapabilities, async () => {
    return engine.getCapabilities()
  })

  ipcMain.handle(IPC_CHANNELS.detectAccountDataSources, async (event) => {
    await checkAccountDiscoveryAccess(event)
    const result = await detectAccountDataSources({
      platform: process.platform, home: app.getPath('home'), documents: app.getPath('documents'), appData: app.getPath('appData')
    })
    await checkAccountDiscoveryAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.chooseAccountDataDirectory, async (event) => {
    await checkAccountDiscoveryAccess(event)
    if (accountDirectoryDialogs.has(event.sender.id)) throw new Error('SOURCE_DIRECTORY_DIALOG_BUSY')
    accountDirectoryDialogs.add(event.sender.id)
    try {
      const selection = await chooseAccountDataDirectory(async () => {
        const result = await dialog.showOpenDialog(dialogParent(event) ?? mainWindow!, {
          title: '选择微信数据库目录（只读检查，不导入密钥）', properties: ['openDirectory'],
          defaultPath: accountDirectoryDialogStart(process.platform, app.getPath('home'))
        })
        await checkAccountDiscoveryAccess(event)
        return result.canceled ? null : result.filePaths[0] ?? null
      })
      await checkAccountDiscoveryAccess(event)
      return selection
    } finally { accountDirectoryDialogs.delete(event.sender.id) }
  })

  ipcMain.handle(IPC_CHANNELS.discoverAccounts, async (_event, sourceLocationId: unknown) => {
    if (typeof sourceLocationId !== 'string') throw new Error('SOURCE_LOCATION_ID_INVALID')
    return engine.discoverAccounts(sourceLocationId)
  })

  ipcMain.handle(IPC_CHANNELS.readAccountDataKey, async (event, request: unknown) => {
    if (!isTrustedMainRendererEvent(event) || shutdownStarted) throw new Error('ACCOUNT_DATA_KEY_CALLER_CHANGED')
    const epoch = accountEpoch
    return readSettingsAccountDataKey(engine, request, () => {
      if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || shutdownStarted || epoch !== accountEpoch) throw new Error('ACCOUNT_DATA_KEY_CALLER_CHANGED')
    })
  })

  ipcMain.handle(IPC_CHANNELS.importDatabaseKey, async (_event, accountId: unknown, databaseKeyHex: unknown) => {
    if (typeof accountId !== 'string' || typeof databaseKeyHex !== 'string') throw new Error('DATABASE_KEY_REQUEST_INVALID')
    if (!/^[0-9a-fA-F]{64}$/.test(databaseKeyHex.trim())) throw new Error('DATABASE_KEY_REQUEST_INVALID')
    try {
      return await engine.importDatabaseKey(accountId, databaseKeyHex)
    } finally {
      // The EngineClient zeroes its byte buffer; this local reference is not
      // persisted or included in diagnostics.
      databaseKeyHex = ''
    }
  })

  ipcMain.handle(IPC_CHANNELS.watchDatabaseKeyAcquisition, async (_event, accountId: unknown, afterEventSeq: unknown) => {
    const normalizedSeq = afterEventSeq ?? 0
    if (typeof accountId !== 'string'
      || typeof normalizedSeq !== 'number'
      || !Number.isSafeInteger(normalizedSeq)
      || normalizedSeq < 0) {
      throw new Error('DATABASE_KEY_ACQUISITION_REQUEST_INVALID')
    }
    return engine.watchDatabaseKeyAcquisition(accountId, normalizedSeq)
  })

  ipcMain.handle(IPC_CHANNELS.acquireDatabaseKey, async (_event, accountId: unknown, processId: unknown, mode: unknown, timeoutSeconds: unknown) => {
    const normalizedMode = mode ?? 'auto'
    const normalizedTimeout = timeoutSeconds ?? 180
    if (typeof accountId !== 'string'
      || typeof processId !== 'number'
      || !Number.isSafeInteger(processId)
      // processId 0 = auto-discover the running WeChat process.
      || processId < 0
      || processId > 0xffff_ffff
      || (normalizedMode !== 'auto' && normalizedMode !== 'memory-scan' && normalizedMode !== 'runtime-capture')
      || typeof normalizedTimeout !== 'number'
      || !Number.isSafeInteger(normalizedTimeout)
      || normalizedTimeout < 1
      || normalizedTimeout > 900) {
      throw new Error('DATABASE_KEY_ACQUISITION_REQUEST_INVALID')
    }
    return await engine.acquireDatabaseKey(
      accountId,
      processId,
      normalizedMode as DatabaseKeyAcquisitionMode,
      normalizedTimeout
    )
  })

  ipcMain.handle(IPC_CHANNELS.readAccountAvatar, (_event, url: unknown) => avatarReadReply(() => avatars.read(url)))

  ipcMain.handle(IPC_CHANNELS.listAccounts, async () => engine.listAccounts())

  ipcMain.handle(IPC_CHANNELS.selectAccount, async (event, accountId: unknown) => {
    if (typeof accountId !== 'string') throw new Error('ACCOUNT_ID_INVALID')
    return changeAccount(async () => {
      const check = () => {
        if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || shutdownStarted) throw new Error('ACCOUNT_CALLER_INVALID')
      }
      check()
      if ((await engine.getApplicationLockStatus()).locked) throw new Error('APP_LOCK_LOCKED')
      check()
      return engine.selectAccount(accountId)
    })
  })

  const analyticsReports = new AnalyticsReportStore(join(app.getPath('userData'), 'analytics-reports'))

  const aggregateRuns = new AggregateRunArchive(analyticsReports)

  ipcMain.handle(IPC_CHANNELS.removeAccount, async (event, accountId: unknown) => {
    if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('ACCOUNT_ID_INVALID')
    return changeAccount(async () => {
      const check = () => checkAccountDiscoveryAccess(event)
      await check()
      const result = await removeAccountWithConfirmation(allow => engine.removeAccount(accountId, allow), async () => {
        const window = dialogParent(event)
        if (!window || window.isDestroyed()) throw new Error('ACCOUNT_REMOVE_CALLER_UNAVAILABLE')
        const answer = await dialog.showMessageBox(window, {
          type: 'warning', title: '仍有未完成或结果未确认的操作',
          message: '仍然从 WeFlow-Lite 移除这个账号？',
          detail: '继续后将关闭账号连接，停用相关定时计划并请求停止未完成任务。历史回执仍可用于核对结果。',
          buttons: ['取消', '仍然移除'], defaultId: 0, cancelId: 0, noLink: true
        })
        return answer.response === 1
      }, check)
      if (result.removed) {
        aggregateRuns.forgetAccount(accountId)
        await analyticsReports.removeAccount(accountId)
      }
      return result
    })
  })

  ipcMain.handle(IPC_CHANNELS.listConversationPage, async (event, accountId: unknown, options: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('CONVERSATION_PAGE_SENDER_INVALID')
    const cursor = options && typeof options === 'object' ? (options as { cursor?: unknown }).cursor : undefined
    const before = cursor === undefined || cursor === '' ? conversationPresentationScope(event) : undefined
    const attempt = before && conversationPresentation.begin(before)
    const page = await engine.listConversationPage(accountId, options)
    const after = before && conversationPresentationScope(event)
    const presentationTicket = attempt !== undefined && before && after
      ? conversationPresentation.issue(attempt, before, after, page.items.length) : undefined
    return presentationTicket === undefined ? page : { ...page, presentationTicket }
  })

  ipcMain.handle(IPC_CHANNELS.startAggregateAnalysis, async (event, accountId: unknown, request: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('ANALYSIS_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    const started = await engine.startAggregateAnalysis(accountId, request)
    aggregateRuns.started(started.analysisId, accountId, request)
    return started
  })

  ipcMain.handle(IPC_CHANNELS.watchAggregateAnalysis, async (event, analysisId: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('ANALYSIS_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    const { snapshot, reportJson } = await engine.watchAggregateAnalysis(analysisId)
    // Saved in the background; a report that cannot be kept is simply counted again next time.
    void aggregateRuns.settled(snapshot, reportJson)
    return snapshot
  })

  ipcMain.handle(IPC_CHANNELS.loadSavedAggregate, async (event, accountId: unknown, request: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('ANALYSIS_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    return analyticsReports.load(accountId, request)
  })

  ipcMain.handle(IPC_CHANNELS.cancelAggregateAnalysis, async (event, analysisId: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('ANALYSIS_SENDER_INVALID')
    return engine.cancelAggregateAnalysis(analysisId)
  })

  const analyticsPreferences = new AnalyticsPreferencesStore(join(app.getPath('userData'), 'analytics-preferences'))

  ipcMain.handle(IPC_CHANNELS.getAnalyticsPreferences, async (event, accountId: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('ANALYSIS_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    return analyticsPreferences.get(accountId)
  })

  const reportWindow = (event: IpcMainInvokeEvent, target: unknown) => {
    const window = target === undefined || target === null ? BrowserWindow.fromWebContents(event.sender) : windowChrome.resolve(event.sender, event.senderFrame, target)
    return window instanceof BrowserWindow && !window.isDestroyed() ? window : null
  }

  ipcMain.handle(IPC_CHANNELS.captureReportRegion, async (event, rect: unknown, target: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('REPORT_EXPORT_SENDER_INVALID')
    const window = reportWindow(event, target)
    if (!window) throw new Error('REPORT_EXPORT_SENDER_INVALID')
    return captureReportRegion(scaleCaptureRect(rect, window.webContents.getZoomFactor()), {
      contentSize: () => {
        if (window.isDestroyed() || window.isMinimized()) return undefined
        const [width, height] = window.getContentSize()
        return { width, height }
      },
      capture: region => window.webContents.capturePage(region)
    })
  })

  let reportExportBusy = false

  ipcMain.handle(IPC_CHANNELS.saveReportImage, async (event, file: unknown, target: unknown) => {
    if (reportExportBusy) throw Error('REPORT_EXPORT_BUSY')
    reportExportBusy = true
    try {
      return await saveReportImage(file, {
        choose: async defaultName => {
          const parent = reportWindow(event, target)
          if (!parent) throw Error('REPORT_EXPORT_SENDER_INVALID')
          const result = await dialog.showSaveDialog(parent, {
            title: '保存 AI 回复图片', defaultPath: defaultName, filters: [{ name: 'PNG 图片', extensions: ['png'] }]
          })
          return result.canceled ? undefined : result.filePath
        },
        check: () => {
          protectionLatch.require()
          if (shutdownStarted || !isTrustedMainRendererEvent(event)) throw Error('REPORT_EXPORT_SENDER_INVALID')
        }
      })
    } finally { reportExportBusy = false }
  })
  ipcMain.handle(IPC_CHANNELS.saveReportImages, async (event, folderName: unknown, files: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('REPORT_EXPORT_SENDER_INVALID')
    if (reportExportBusy) throw new Error('REPORT_EXPORT_BUSY')
    reportExportBusy = true
    try {
      return await saveReportImages(folderName, files, {
        choose: async () => {
          const parent = dialogParent(event)
          if (!parent || parent.isDestroyed()) throw new Error('REPORT_EXPORT_SENDER_INVALID')
          const result = await dialog.showOpenDialog(parent, { title: '选择报告图片的保存文件夹', properties: ['openDirectory', 'createDirectory'] })
          return result.canceled || !result.filePaths[0] ? undefined : result.filePaths[0]
        },
        check: () => { if (shutdownStarted || !isTrustedMainRendererEvent(event)) throw new Error('REPORT_EXPORT_SENDER_INVALID') }
      })
    } finally { reportExportBusy = false }
  })

  ipcMain.handle(IPC_CHANNELS.contactDirectory, async (event, accountId: unknown, options: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('CONTACT_DIRECTORY_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (typeof accountId !== 'string') throw new Error('CONTACT_DIRECTORY_ACCOUNT_INVALID')
    return engine.contactDirectory(accountId, options)
  })

  ipcMain.handle(IPC_CHANNELS.chatExportStats, async (event, accountId: unknown, conversationIds: unknown, options: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    return engine.chatExportStats(accountId, conversationIds, options)
  })

  ipcMain.handle(IPC_CHANNELS.chatExportCapabilities, async (event) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    return engine.chatExportCapabilities()
  })

  ipcMain.handle(IPC_CHANNELS.chatExportStart, async (event, request: unknown) => {
    if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed()) throw new Error('EXPORT_SENDER_INVALID')
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (shutdownStarted) throw new Error('APP_SHUTTING_DOWN')
    const result = await chatExportJobTiming.observeStart(() => conversationPresentationScope(event), request, async () => {
      const deadline = reportExportDeadline()
      if ((await engine.getApplicationLockStatus(deadline)).locked) throw new Error('APP_LOCK_LOCKED')
      return engine.startChatExport(request, deadline)
    })
    if (!event.sender.isDestroyed()) trackChatExportJobSender(event.sender)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.chatExportList, async (event, accountId: unknown) => {
    if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed()) throw new Error('EXPORT_SENDER_INVALID')
    const deadline = reportExportDeadline()
    if ((await engine.getApplicationLockStatus(deadline)).locked) throw new Error('APP_LOCK_LOCKED')
    const jobs = (await engine.listChatExports(accountId, deadline)).filter(job => !job.kind || job.kind === 'chat')
    // Jobs found again after a reload: their finished outputs become this window's receipts too.
    if (!event.sender.isDestroyed()) {
      trackChatExportJobSender(event.sender)
      for (const job of jobs) recordChatExportOutputs(event.sender.id, job)
    }
    return jobs
  })

  ipcMain.handle(IPC_CHANNELS.chatExportWatch, async (event, jobId: unknown) => {
    if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed()) throw new Error('EXPORT_SENDER_INVALID')
    const id = chatExportJobId(jobId)
    if ((await engine.getApplicationLockStatus(reportExportDeadline())).locked) throw new Error('APP_LOCK_LOCKED')
    if (event.sender.isDestroyed()) return
    trackChatExportJobSender(event.sender)
    chatExportWatchers.subscribe(event.sender.id, id)
  })

  ipcMain.handle(IPC_CHANNELS.chatExportUnwatch, async (event, jobId: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    chatExportWatchers.unsubscribe(event.sender.id, chatExportJobId(jobId))
  })

  ipcMain.handle(IPC_CHANNELS.chatExportCancel, async (event, jobId: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    await chatExportJobTiming.observeCancel(() => conversationPresentationScope(event), jobId, () => engine.cancelChatExport(jobId))
  })

  ipcMain.handle(IPC_CHANNELS.listContacts, async (_event, accountId: unknown, query: unknown, pageSize: unknown, offset: unknown) => {
    if (typeof accountId !== 'string' || (typeof query !== 'undefined' && typeof query !== 'string')) throw new Error('CONTACT_QUERY_INVALID')
    const size = typeof pageSize === 'number' && Number.isInteger(pageSize) ? Math.max(1, Math.min(1000, pageSize)) : 100
    const cursor = typeof offset === 'number' && Number.isInteger(offset) ? Math.max(0, Math.min(2_000_000_000, offset)) : 0
    return engine.listContacts(accountId, query ?? '', size, cursor)
  })

  ipcMain.handle(IPC_CHANNELS.getImageMediaStatus, async (_event, accountId: unknown, verifySample: unknown) => {
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (typeof accountId !== 'string' || !accountId.trim() || (typeof verifySample !== 'undefined' && typeof verifySample !== 'boolean')) {
      throw new Error('IMAGE_MEDIA_REQUEST_INVALID')
    }
    return engine.getImageMediaStatus(accountId, verifySample !== false)
  })

  ipcMain.handle(IPC_CHANNELS.configureImageKeyAuto, async (_event, accountId: unknown) => {
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('IMAGE_KEY_REQUEST_INVALID')
    return engine.configureImageKeyAuto(accountId)
  })

  ipcMain.handle(IPC_CHANNELS.configureImageKeyMemory, async (_event, accountId: unknown) => {
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('IMAGE_KEY_REQUEST_INVALID')
    return engine.configureImageKeyMemory(accountId)
  })

  ipcMain.handle(IPC_CHANNELS.configureImageKeyManual, async (_event, accountId: unknown, xorKey: unknown, aesKeyHex: unknown) => {
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (typeof accountId !== 'string'
      || !accountId.trim()
      || typeof xorKey !== 'number'
      || !Number.isInteger(xorKey)
      || xorKey < 0
      || xorKey > 255
      || typeof aesKeyHex !== 'string'
      || !/^[0-9a-fA-F]{32}$/.test(aesKeyHex.trim())) {
      throw new Error('IMAGE_KEY_REQUEST_INVALID')
    }
    try {
      return await engine.configureImageKeyManual(accountId, xorKey, aesKeyHex)
    } finally {
      aesKeyHex = ''
    }
  })

  ipcMain.handle(IPC_CHANNELS.clearImageKey, async (_event, accountId: unknown) => {
    if (blocksBusinessOperations()) throw new Error(JOINT_PROTECTION_ERROR)
    if (typeof accountId !== 'string' || !accountId.trim()) throw new Error('IMAGE_MEDIA_REQUEST_INVALID')
    return engine.clearImageKey(accountId)
  })

  ipcMain.handle(IPC_CHANNELS.chooseChatExportPath, async (event, format: unknown, conversationName: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    const options = chatExportSaveOptions(format, conversationName)
    const parent = dialogParent(event)
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    if (!chatExportSenders.has(event.sender)) { const senderId = event.sender.id; chatExportSenders.add(event.sender); event.sender.once('destroyed', () => chatExportReceipts.clear(senderId)) }
    chatExportReceipts.approveFile(event.sender.id, result.filePath)
    return result.filePath
  })

  ipcMain.handle(IPC_CHANNELS.chooseChatExportDirectory, async (event) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    const options = { title: '选择批量聊天导出文件夹', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
    const parent = dialogParent(event)
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    if (!chatExportSenders.has(event.sender)) { const senderId = event.sender.id; chatExportSenders.add(event.sender); event.sender.once('destroyed', () => chatExportReceipts.clear(senderId)) }
    chatExportReceipts.approveDirectory(event.sender.id, result.filePaths[0])
    return result.filePaths[0]
  })

  ipcMain.handle(IPC_CHANNELS.revealChatExport, async (event, path: unknown) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_RECEIPT_REQUIRED')
    // An export job's folder holds one folder per conversation: open it, not its parent.
    // Only a real directory is opened; openPath would run a file put in its place.
    if (chatExportReceipts.hasDirectory(event.sender.id, path)) {
      const metadata = await lstat(path).catch(() => undefined)
      if (!metadata?.isDirectory() || metadata.isSymbolicLink() || await shell.openPath(path)) throw new Error('EXPORT_DIRECTORY_OPEN_FAILED')
      return
    }
    if (chatExportReceipts.has(event.sender.id, path)) { shell.showItemInFolder(path); return }
    const directory = chatExportReceipts.pendingDirectory(event.sender.id, path)
    if (!directory) throw new Error('EXPORT_RECEIPT_REQUIRED')
    if (await shell.openPath(directory)) throw new Error('EXPORT_DIRECTORY_OPEN_FAILED')
  })

  ipcMain.handle(IPC_CHANNELS.exportConversation, async (event, accountId: unknown, conversationId: unknown, format: unknown, destinationPath: unknown, includeMedia: unknown = false, range: unknown = {}) => {
    if (!isTrustedMainRendererEvent(event)) throw new Error('EXPORT_SENDER_INVALID')
    if (typeof accountId !== 'string' || typeof conversationId !== 'string' || typeof format !== 'string' || typeof destinationPath !== 'string' || typeof includeMedia !== 'boolean') throw new Error('EXPORT_REQUEST_INVALID')
    const execute = () => engine.exportConversation(accountId, conversationId, format, destinationPath, includeMedia, range)
    const result = format === 'json' && !includeMedia
      ? await conversationExportTiming.observe(() => event.sender.isDestroyed() ? undefined : conversationPresentationScope(event), execute)
      : await execute()
    if (!event.sender.isDestroyed()) {
      const senderId = event.sender.id
      if (!chatExportSenders.has(event.sender)) {
        chatExportSenders.add(event.sender)
        event.sender.once('destroyed', () => chatExportReceipts.clear(senderId))
      }
      chatExportReceipts.record(senderId, result.destinationPath)
      if (result.mediaManifestPath) chatExportReceipts.recordManifest(senderId, result.mediaManifestPath)
    }
    return result
  })

  const checkChatScheduleAccess = async (event: IpcMainInvokeEvent) => {
    if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed()) throw new Error('CHAT_EXPORT_SCHEDULE_CALLER_INVALID')
    if (blocksBusinessOperations() || shutdownStarted) throw new Error(JOINT_PROTECTION_ERROR)
    const status = await engine.getApplicationLockStatus()
    if (status.locked) throw new Error('APP_LOCK_LOCKED')
    if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || blocksBusinessOperations() || shutdownStarted) throw new Error('CHAT_EXPORT_SCHEDULE_CALLER_INVALID')
  }

  ipcMain.handle(IPC_CHANNELS.readChatExportManifest, async (event, path: unknown) => readExportManifest(path, {
    hasReceipt: (candidate): candidate is string => chatExportReceipts.hasManifest(event.sender.id, candidate),
    checkAccess: () => checkChatScheduleAccess(event)
  }))

  ipcMain.handle(IPC_CHANNELS.listChatExportRuns, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.listChatExportRuns(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.listChatExportAttempts, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.listChatExportAttempts(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.getChatExportAttempt, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.getChatExportAttempt(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.retryChatExportAttempt, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.retryChatExportAttempt(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.revealChatExportRun, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const record = await engine.getChatExportRun(raw)
    if (!record.artifactCount) throw new Error('CHAT_EXPORT_REVEAL_NO_ARTIFACTS')
    const root = engine.getArtifactRoot()
    return revealChatExportDirectory(root, record.runId, {
      check: async () => {
        await checkChatScheduleAccess(event)
        const current = await engine.getChatExportRun(raw)
        if (!current.artifactCount) throw new Error('CHAT_EXPORT_REVEAL_NO_ARTIFACTS')
        if (!isTrustedMainRendererEvent(event) || event.sender.isDestroyed() || blocksBusinessOperations() || shutdownStarted) throw new Error('CHAT_EXPORT_REVEAL_CALLER_INVALID')
        if (engine.getArtifactRoot() !== root) throw new Error('CHAT_EXPORT_REVEAL_RUNTIME_CHANGED')
      },
      reveal: directory => shell.showItemInFolder(directory)
    })
  })

  ipcMain.handle(IPC_CHANNELS.getChatExportRun, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.getChatExportRun(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.listChatExportSchedules, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.listChatExportSchedules(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.getChatExportSchedule, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.getChatExportSchedule(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.saveChatExportSchedule, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.saveChatExportSchedule(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.deleteChatExportSchedule, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.deleteChatExportSchedule(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.runChatExportScheduleNow, async (event, raw: unknown) => {
    await checkChatScheduleAccess(event)
    const result = await engine.runChatExportScheduleNow(raw)
    await checkChatScheduleAccess(event)
    return result
  })

  splash?.stage(preparingRuntime, .55)

  await withStartupDiagnostics(appLog, reconcileEngineGate)

  integration = installIntegration({ ipc: ipcMain, userData: app.getPath('userData'), engine,
    accountEpoch: () => accountEpoch,
    check: () => {
      if (shutdownStarted || blocksBusinessOperations()) throw new IntegrationError('RUNTIME_UNAVAILABLE', 503)
      if (accountChanging || engine.getStatus().state !== 'ready') throw new IntegrationError('ACCOUNT_CONTEXT_CHANGED', 409)
    }
  })
  await integration.start()

  splash?.stage('正在打开主窗口…', .85)

  startupComplete = true

  showMainWindow()

  app.on('activate', () => {
    showMainWindow()
  })
}).catch(error => {
  // A failed start must not leave the splash up on its own.
  splash?.close()
  splash = null
  if(containAuthorizationException(error)) {
    startupComplete=true
    showMainWindow()
    return
  }
  throw error
})

function isTrustedMainRendererEvent(event: Pick<IpcMainInvokeEvent,'sender'|'senderFrame'>): boolean {
  const window = mainWindow
  return Boolean(
    window
    && !window.isDestroyed()
    && event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame
  )
}

function conversationPresentationScope(event: IpcMainInvokeEvent): ConversationPresentationScope | undefined {
  if (!appLog.enabled) {
    conversationPresentation.clear()
    return undefined
  }
  if (shutdownStarted || accountChanging || blocksBusinessOperations() || !isTrustedMainRendererEvent(event) || !event.senderFrame) return undefined
  const backend = engine.diagnosticSnapshot()
  if (!backend.connected || backend.state !== 'ready') return undefined
  return { frame: event.senderFrame, engineGeneration: backend.generation, accountEpoch }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', event => {
  if (shutdownStarted) return
  shutdownStarted = true
  splash?.close()
  splash = null
  event.preventDefault()
  void (async () => {
    try { await integration?.stop() } finally { await engine.stop() }
  })().finally(() => app.quit())
})
