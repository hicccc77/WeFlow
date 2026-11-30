// 'bypass' is written at once and never waits for, or holds, the serial lane.
// The Engine answers it from its request loop while another request runs.
export type EngineRequestPriority = 'interactive' | 'foreground' | 'normal' | 'background' | 'bypass' | 'status' | 'message' | 'work'

export const REPORT_EXPORT_RPC_TIMEOUT_MS = 180_000

export function reportExportDeadline(): number {
  return performance.now() + REPORT_EXPORT_RPC_TIMEOUT_MS
}

type BypassedRequest<T> = {
  resolve: (response: T) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

type WaitingRequest<T> = {
  operation: string
  enqueuedAt: number
  dispatchedAt?:number
  id: bigint
  send: () => void
  timeoutMs: number
  deadline?: number
  priority: EngineRequestPriority
  blocksStatus: boolean
  resolve: (response: T) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}
function messageOrderingBarrier(operation: string): boolean {
  return !['listAccounts','listConversations','listMessages','searchMessages','listContacts','locateMessage',
    'getDataRevision','getDataWatchTargets','getApplicationLockStatus','getCapabilities',
    'prepareDeliveredMessageRecord'].includes(operation)
}

export function engineRequestPriority(frame: {
  listAccounts?: unknown; startMaterialTextSend?: unknown; stageMessageMedia?: unknown
  recoverMaterialTextSend?: unknown; watchMessageSend?: unknown; cancelMessageSend?: unknown; closeMessageSession?: unknown
  getApplicationLockStatus?: unknown
  acquireDatabaseKey?: unknown
  watchDatabaseKeyAcquisition?: unknown
  resolveMessageMedia?: { preferLive?: boolean }
  listMessages?: unknown
  listConversations?: unknown
  getDataRevision?: unknown
  getDataWatchTargets?: unknown
  watchAggregateAnalysis?: unknown
  startAggregateAnalysis?: unknown
  cancelAggregateAnalysis?: unknown
  getConversationDayCounts?: unknown
  listFavorites?: unknown
  resolveFavoriteMedia?: unknown
  listFavoriteMediaSlots?: unknown
  listMomentAuthors?: unknown
  resolveMomentEmoji?: unknown
  getContactProfile?: unknown
  getChatExportStats?: unknown
  listChatExports?: unknown
  watchChatExport?: unknown
  getCdnMediaFetch?: unknown
}): EngineRequestPriority {
  // Progress of a running key acquisition must arrive while that acquisition
  // still holds the lane; otherwise the poll would only return after it ends.
  if (frame.watchDatabaseKeyAcquisition) return 'bypass'
  if (frame.getApplicationLockStatus) return 'status'
  // These frames are owned by independent Engine workers. Waiting for their
  // reply must not occupy the interactive serial lane.
  if (frame.startAggregateAnalysis || frame.watchAggregateAnalysis || frame.cancelAggregateAnalysis
    || frame.getChatExportStats || frame.getConversationDayCounts) return 'work'
  if (frame.listAccounts || frame.startMaterialTextSend || frame.stageMessageMedia || frame.recoverMaterialTextSend
    || frame.watchMessageSend || frame.cancelMessageSend || frame.closeMessageSession) return 'message'
  if (frame.resolveMessageMedia) return frame.resolveMessageMedia.preferLive === true ? 'interactive' : 'normal'
  if (frame.getDataRevision || frame.getDataWatchTargets) return 'background'
  // Live DB writes repeatedly refresh these pages. Putting every refresh above
  // automatic media can starve visible images indefinitely in a busy account.
  if (frame.listMessages || frame.listConversations) return 'normal'
  // Favorite pages and pictures wait their turn behind an open chat instead
  // of jumping ahead of it.
  if (frame.listFavorites || frame.resolveFavoriteMedia || frame.listFavoriteMediaSlots) return 'normal'
  // The moments friend list scans the whole timeline; an open chat should not wait behind it.
  if (frame.listMomentAuthors) return 'normal'
  // Comment stickers load as cards scroll into view, like chat stickers.
  if (frame.resolveMomentEmoji) return 'normal'
  // A detail pane profile is a page read, not a chat interaction.
  if (frame.getContactProfile) return 'normal'
  // Export progress is polled while a job runs; an open chat goes first.
  if (frame.listChatExports || frame.watchChatExport || frame.getCdnMediaFetch) return 'normal'
  return 'interactive'
}

/** A status read must not pass an earlier queued lock/credential transition. */
export function engineRequestBlocksStatus(frame: {
  provisionApplicationLock?: unknown; unlockApplication?: unknown; lockApplication?: unknown
  configureApplicationLock?: unknown; resetApplicationLock?: unknown
  selectAccount?: unknown; removeAccount?: unknown; discoverAccounts?: unknown
  importDatabaseKey?: unknown; acquireDatabaseKey?: unknown
  activateLicense?: unknown; refreshLicense?: unknown; deactivateLicense?: unknown
}): boolean {
  return Boolean(frame.provisionApplicationLock || frame.unlockApplication || frame.lockApplication
    || frame.configureApplicationLock || frame.resetApplicationLock || frame.selectAccount || frame.removeAccount
    || frame.discoverAccounts || frame.importDatabaseKey || frame.acquireDatabaseKey || frame.activateLicense
    || frame.refreshLicense || frame.deactivateLicense)
}

// Engine handles stdin frames serially. A request's execution timeout must not
// include time spent behind another request (image-key discovery can take 180s).
export class EngineRequestQueue<T> {
  private readonly waiting = new Map<bigint, WaitingRequest<T>>()
  private readonly bypassed = new Map<bigint, BypassedRequest<T>>()
  private foregroundBurst = 0
  private activeId: bigint | null = null
  private activeBlocksStatus = false
  private activeInfo:{id:bigint;operation:string;dispatchedAt:number}|null=null
  private readonly maxQueueWaitMs: number
  private readonly now: () => number

  constructor(maxQueueWaitMs = 240_000, now = () => performance.now()) {
    this.maxQueueWaitMs = maxQueueWaitMs
    this.now = now
  }

  snapshot():{pendingRequests:number;blockingRequestId?:number;blockingOperation?:string;blockingMs?:number}{
    const active=this.activeInfo
    return {pendingRequests:Math.max(0,this.waiting.size-(this.activeId!==null&&this.waiting.has(this.activeId)?1:0)),...(active?{blockingRequestId:Number(active.id),blockingOperation:active.operation,blockingMs:performance.now()-active.dispatchedAt}:{})}
  }
  private remaining(limitMs: number, deadline?: number): number {
    return deadline === undefined ? limitMs : Math.min(limitMs, deadline - this.now())
  }

  enqueue(id: bigint, send: () => void, timeoutMs: number, priority: EngineRequestPriority | boolean = 'interactive', blocksStatus = false,operation='request', deadline?: number): Promise<T> {
    const queueBudget = this.remaining(this.maxQueueWaitMs, deadline)
    if (queueBudget <= 0) return Promise.reject(new Error('ENGINE_REQUEST_QUEUE_TIMEOUT'))
    let lane = typeof priority === 'boolean' ? (priority ? 'background' : 'interactive') : priority
    const transitionWaiting = this.activeBlocksStatus || [...this.waiting.values()].some(request => request.blocksStatus)
    const messageBarrier = [...this.waiting.values()].some(request => request.id !== this.activeId && request.priority !== 'message' && messageOrderingBarrier(request.operation))
    if (lane === 'bypass' || ((lane === 'status' || lane === 'work') && !transitionWaiting)
      || (lane === 'message' && ['applyMessageMutation','prepareDeliveredMessageRecord'].includes(this.activeInfo?.operation ?? '') && !transitionWaiting && !messageBarrier)) return this.sendBypassed(id, send, this.remaining(timeoutMs, deadline))
    if (lane === 'status') lane = 'interactive'
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const request = this.waiting.get(id)
        if (!request || this.activeId === id) return
        this.waiting.delete(id)
        reject(new Error('ENGINE_REQUEST_QUEUE_TIMEOUT'))
      }, queueBudget)
      this.waiting.set(id, { id, send, timeoutMs, deadline, priority: lane, blocksStatus, operation, enqueuedAt: this.now(), resolve, reject, timer })
      this.dispatchNext()
    })
  }

  receive(id: bigint, response: T): void {
    const bypass = this.bypassed.get(id)
    if (bypass) {
      clearTimeout(bypass.timer)
      this.bypassed.delete(id)
      bypass.resolve(response)
      return
    }
    if (this.activeId !== id) return
    const request = this.waiting.get(id)
    if (request) {
      clearTimeout(request.timer)
      this.waiting.delete(id)
      request.resolve(response)
    }
    this.activeId = null
    this.activeBlocksStatus = false
    this.activeInfo=null
    this.dispatchNext()
  }

  abort(id: bigint): void {
    const bypass = this.bypassed.get(id)
    if (bypass) {
      clearTimeout(bypass.timer)
      this.bypassed.delete(id)
      bypass.reject(new Error('ENGINE_REQUEST_ABORTED'))
      return
    }
    const request = this.waiting.get(id)
    if (!request) return
    clearTimeout(request.timer)
    this.waiting.delete(id)
    request.reject(new Error('ENGINE_REQUEST_ABORTED'))
    // An already-written operation is still running. Keep its lane occupied
    // until its response arrives; do not replay it or time out the next caller.
  }

  failAll(error: Error): void {
    const requests = [...this.waiting.values()]
    const bypassed = [...this.bypassed.values()]
    this.waiting.clear()
    this.bypassed.clear()
    this.activeId = null
    this.activeBlocksStatus = false
    this.activeInfo=null
    for (const request of requests) {
      clearTimeout(request.timer)
      request.reject(error)
    }
    for (const request of bypassed) {
      clearTimeout(request.timer)
      request.reject(error)
    }
  }

  private sendBypassed(id: bigint, send: () => void, timeoutMs: number): Promise<T> {
    if (timeoutMs <= 0) return Promise.reject(new Error('ENGINE_REQUEST_QUEUE_TIMEOUT'))
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.bypassed.delete(id)) return
        reject(new Error('ENGINE_REQUEST_TIMEOUT'))
      }, timeoutMs)
      this.bypassed.set(id, { resolve, reject, timer })
      try {
        send()
      } catch (error) {
        clearTimeout(timer)
        this.bypassed.delete(id)
        reject(error instanceof Error ? error : new Error('ENGINE_REQUEST_FAILED'))
      }
    })
  }

  private dispatchNext(): void {
    this.dispatchQueuedWork()
    if (this.activeId !== null) return
    // Keep account/security actions and explicit HD first. Page refreshes and
    // automatic media share FIFO order; aged polling gets the next idle slot.
    // Account/credential transitions still precede it. No concurrency
    // or dispatch-guard behavior changes at the Native boundary.
    const candidates = [...this.waiting.values()]
    const agedBackground = candidates.some(candidate => candidate.blocksStatus) ? undefined
      : candidates.find(candidate => candidate.priority === 'background' && this.now() - candidate.enqueuedAt >= 1000)
    const normal = candidates.find(candidate => candidate.priority === 'normal')
    const foreground = candidates.find(candidate => candidate.priority === 'foreground')
    const request = agedBackground ?? candidates.find(candidate => candidate.priority === 'interactive' || candidate.priority === 'message')
      ?? (this.foregroundBurst < 3 || !normal ? foreground : undefined) ?? normal ?? foreground ?? candidates[0]
    if (!request) return
    this.foregroundBurst = request.priority === 'foreground' ? this.foregroundBurst + 1 : 0
    this.activeId = request.id
    this.activeBlocksStatus = request.blocksStatus
    request.dispatchedAt=performance.now()
    this.activeInfo={id:request.id,operation:request.operation,dispatchedAt:request.dispatchedAt}
    clearTimeout(request.timer)
    const responseBudget = this.remaining(request.timeoutMs, request.deadline)
    request.timer = setTimeout(() => {
      if (this.activeId !== request.id || !this.waiting.delete(request.id)) return
      request.reject(new Error('ENGINE_REQUEST_TIMEOUT'))
      // The serial Engine may still be executing this request. A late response
      // releases the lane; queued work has a separate, bounded waiting budget.
    }, responseBudget)
    try {
      if (responseBudget <= 0) throw new Error('ENGINE_REQUEST_QUEUE_TIMEOUT')
      request.send()
      if (['applyMessageMutation','prepareDeliveredMessageRecord'].includes(request.operation)) this.dispatchQueuedMessages()
    } catch (error) {
      clearTimeout(request.timer)
      this.waiting.delete(request.id)
      this.activeId = null
      this.activeBlocksStatus = false
      this.activeInfo=null
      request.reject(error instanceof Error ? error : new Error('ENGINE_REQUEST_FAILED'))
      this.dispatchNext()
    }
  }

  private dispatchQueuedWork(): void {
    if (this.activeBlocksStatus || [...this.waiting.values()].some(request => request.blocksStatus)) return
    for (const request of this.waiting.values()) {
      if (request.priority !== 'work' || request.id === this.activeId) continue
      this.waiting.delete(request.id)
      clearTimeout(request.timer)
      void this.sendBypassed(request.id, request.send, this.remaining(request.timeoutMs, request.deadline)).then(request.resolve, request.reject)
    }
  }

  private dispatchQueuedMessages(): void {
    let barrier = false
    for (const request of this.waiting.values()) {
      if (request.id === this.activeId) continue
      barrier ||= request.blocksStatus || (request.priority !== 'message' && messageOrderingBarrier(request.operation))
      if (barrier || request.priority !== 'message') continue
      this.waiting.delete(request.id)
      clearTimeout(request.timer)
      void this.sendBypassed(request.id, request.send, this.remaining(request.timeoutMs, request.deadline)).then(request.resolve, request.reject)
    }
  }
}
