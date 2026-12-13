import type { ImageMediaStatus } from '../../shared/bridge'
import { isSecurityCheckError } from './diagnostics.ts'

export type ImageMediaOperation = 'status' | 'verify' | 'auto' | 'memory' | 'manual' | 'clear'
export type ImageMediaSettingsState = {
  accountId: string
  status: ImageMediaStatus | null
  operation: ImageMediaOperation | null
  errorCode: string
}
type ImageMediaApi = {
  getImageStatus(accountId: string, verifySample: boolean): Promise<ImageMediaStatus>
  configureImageKeyAuto(accountId: string): Promise<ImageMediaStatus>
  configureImageKeyMemory(accountId: string): Promise<ImageMediaStatus>
  configureImageKeyManual(accountId: string, xorKey: number, aesKeyHex: string): Promise<ImageMediaStatus>
  clearImageKey(accountId: string): Promise<ImageMediaStatus>
}
type ManualImageKey = { xorKey: number; aesKeyHex: string }

const safeCodes = new Set([
  'IMAGE_KEY_NOT_CONFIGURED', 'IMAGE_KEY_WORKER_NOT_CONFIGURED', 'IMAGE_KEY_WORKER_START_FAILED',
  'IMAGE_KEY_WORKER_TIMEOUT', 'IMAGE_KEY_CONFIGURE_FAILED', 'IMAGE_KEY_CLEAR_FAILED',
  'IMAGE_KEY_TEMPLATE_NOT_FOUND', 'IMAGE_KEY_CODE_NOT_FOUND', 'IMAGE_KEY_SCAN_LIMIT', 'IMAGE_KEY_SCAN_NO_MATCH',
  'IMAGE_MEDIA_STATUS_FAILED', 'IMAGE_MEDIA_OPERATION_FAILED', 'IMAGE_MEDIA_SAMPLE_NOT_FOUND',
  'IMAGE_MEDIA_SAMPLE_SCAN_LIMIT', 'IMAGE_MEDIA_SAMPLE_UNAVAILABLE', 'IMAGE_MEDIA_VERIFICATION_TIMEOUT', 'KEY_HELPER_TIMEOUT',
  'IMAGE_MEDIA_VERIFICATION_FAILED', 'IMAGE_MEDIA_ACCOUNT_ROOT_NOT_FOUND',
  'NATIVE_IMAGE_MEDIA_INDEX_PENDING', 'NATIVE_IMAGE_MEDIA_DECRYPT_FAILED', 'NATIVE_IMAGE_KEY_UNAVAILABLE',
  'ACCOUNT_HANDLE_NOT_OPEN', 'ENGINE_REQUEST_TIMEOUT', 'ENGINE_REQUEST_QUEUE_TIMEOUT', 'ENGINE_DISCONNECTED', 'IMAGE_KEY_INPUT_INVALID',
  // Real acquisition diagnostics raised by the key worker/helper. Masking these
  // to IMAGE_MEDIA_OPERATION_FAILED is what made auto-configure failures
  // undiagnosable; the log file (image-key.log) carries the same codes.
  'IMAGE_KEY_PROVIDER_NOT_CONFIGURED', 'IMAGE_KEY_PROVIDER_AUTH_FAILED', 'IMAGE_KEY_HELPER_FAILED',
  'IMAGE_KEY_HELPER_OUTPUT_INVALID', 'IMAGE_KEY_HELPER_START_FAILED', 'IMAGE_KEY_HELPER_PATH_INVALID',
  'KEY_HELPER_START_FAILED', 'KEY_HELPER_PATH_INVALID', 'KEY_HELPER_OUTPUT_INVALID', 'KEY_HELPER_FAILED',
  'KEY_HELPER_INPUT_FAILED', 'KEY_HELPER_WAIT_FAILED', 'KEY_HELPER_OUTPUT_TOO_LARGE',
  'KEY_PROVIDER_AUTH_FAILED', 'KEY_VAULT_SEAL_FAILED', 'KEY_VAULT_PIPE_FAILED', 'KEY_VAULT_TICKET_REJECTED',
  'KEY_INGEST_EXPIRED', 'NATIVE_INGEST_TICKET_UNAVAILABLE', 'KEY_WORKER_EXITED', 'KEY_RUNTIME_POLICY_REJECTED',
  'ENGINE_STOPPED', 'ENGINE_START_FAILED', 'IMAGE_MEDIA_STATUS_MISSING',
  'IMAGE_KEY_DAT_VERIFICATION_FAILED', 'IMAGE_KEY_REQUEST_INVALID', 'IMAGE_KEY_INGEST_TICKET_INVALID',
  'IMAGE_KEY_RESPONSE_INVALID', 'IMAGE_KEY_AUTO_PLATFORM_UNSUPPORTED',
  'IMAGE_KEY_PROCESS_NOT_FOUND', 'IMAGE_KEY_MEMORY_SCAN_FAILED', 'IMAGE_KEY_MEMORY_SCAN_UNAVAILABLE'
])
const verificationPendingCodes = new Set([
  'IMAGE_MEDIA_SAMPLE_NOT_FOUND', 'IMAGE_MEDIA_SAMPLE_SCAN_LIMIT', 'IMAGE_MEDIA_SAMPLE_UNAVAILABLE',
  'IMAGE_MEDIA_VERIFICATION_TIMEOUT', 'NATIVE_IMAGE_MEDIA_INDEX_PENDING'
])

/** Only known diagnostic identifiers can reach the view; never render IPC text. */
export function safeImageMediaCode(reason: unknown, fallback = 'IMAGE_MEDIA_OPERATION_FAILED'): string {
  const text = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : ''
  return text.match(/\b[A-Z][A-Z0-9_]+\b/g)?.find(code => safeCodes.has(code) || isSecurityCheckError(code)) ?? fallback
}

export function imageMediaErrorLabel(code: string): string {
  if (isSecurityCheckError(code)) return '环境异常'
  if (code === 'IMAGE_KEY_NOT_CONFIGURED' || code === 'NATIVE_IMAGE_KEY_UNAVAILABLE') return '尚未设置图片密钥，请先自动获取或手动输入。'
  if (code === 'IMAGE_KEY_INPUT_INVALID') return '请填写 0–255 的数值和 32 位十六进制密钥。'
  if (code === 'IMAGE_KEY_TEMPLATE_NOT_FOUND') return '未找到可验证的近期图片，请先在微信中打开一张图片，再重新获取。'
  if (code === 'IMAGE_KEY_SCAN_LIMIT') return '图片样本扫描已达到本次数量或时间上限，尚未完成验证，请重试或查看检测详情。'
  if (code === 'IMAGE_KEY_CODE_NOT_FOUND') return '微信图片缓存尚未准备好，请保持微信登录并打开一张图片后重试。'
  if (code === 'IMAGE_KEY_SCAN_NO_MATCH') return '未从缓存或微信内存中找到可用的图片密钥，请确认账号后重试。'
  if (code === 'IMAGE_KEY_PROCESS_NOT_FOUND') return '未找到运行中的微信进程，请先打开并登录微信后重试。'
  if (code === 'IMAGE_KEY_MEMORY_SCAN_FAILED') return '内存扫描未能定位图片密钥，请先在微信中打开一张图片后重试。'
  if (code === 'IMAGE_KEY_MEMORY_SCAN_UNAVAILABLE') return '当前环境无法使用内存扫描，请手动输入密钥。'
  if (code === 'IMAGE_KEY_PROVIDER_NOT_CONFIGURED') return '自动获取组件未就绪，请重启 WeFlow-Lite 后重试；也可以手动输入密钥。'
  if (code === 'IMAGE_KEY_PROVIDER_AUTH_FAILED' || code === 'KEY_PROVIDER_AUTH_FAILED') return '自动获取组件的调用校验失败，请重启 WeFlow-Lite 后重试。'
  if (code === 'IMAGE_KEY_HELPER_FAILED' || code === 'KEY_HELPER_FAILED' || code === 'KEY_HELPER_INPUT_FAILED' || code === 'KEY_HELPER_WAIT_FAILED' || code === 'KEY_HELPER_OUTPUT_TOO_LARGE' || code === 'IMAGE_KEY_HELPER_OUTPUT_INVALID' || code === 'KEY_HELPER_OUTPUT_INVALID') return '取钥辅助程序执行失败，请确认微信已打开后重试；详情见日志 image-key.log。'
  if (code === 'KEY_VAULT_SEAL_FAILED' || code === 'KEY_VAULT_PIPE_FAILED' || code === 'KEY_VAULT_TICKET_REJECTED' || code === 'KEY_INGEST_EXPIRED' || code === 'NATIVE_INGEST_TICKET_UNAVAILABLE') return '本机密钥保险库通道异常，请重启 WeFlow-Lite 后重试。'
  if (code === 'IMAGE_KEY_HELPER_START_FAILED' || code === 'IMAGE_KEY_HELPER_PATH_INVALID' || code === 'KEY_HELPER_START_FAILED' || code === 'KEY_HELPER_PATH_INVALID' || code === 'KEY_WORKER_EXITED') return '取钥辅助程序未能启动或提前退出，请重启或重新安装 WeFlow-Lite。'
  if (code === 'ENGINE_STOPPED' || code === 'ENGINE_START_FAILED') return '连接服务已停止或启动失败，请等待恢复连接后重试。'
  if (code === 'IMAGE_MEDIA_STATUS_MISSING') return '引擎未返回图片状态，请稍后重新检测。'
  if (code === 'IMAGE_KEY_DAT_VERIFICATION_FAILED') return '缓存密钥无法解开本机图片，请确认账号与微信登录状态后重试。'
  if (code === 'IMAGE_KEY_RESPONSE_INVALID') return '引擎返回的密钥结果不完整，请重试；详情见日志 image-key.log。'
  if (code === 'IMAGE_KEY_AUTO_PLATFORM_UNSUPPORTED') return '当前系统暂不支持自动获取，请手动输入密钥。'
  if (code === 'IMAGE_KEY_REQUEST_INVALID' || code === 'IMAGE_KEY_INGEST_TICKET_INVALID') return '自动获取请求无效，请重启 WeFlow-Lite 后重试。'
  if (code === 'IMAGE_MEDIA_SAMPLE_NOT_FOUND') return '本机暂未找到已下载且可验证的图片，请先在微信中下载一张近期图片。'
  if (code === 'IMAGE_MEDIA_SAMPLE_SCAN_LIMIT') return '本次图片检查数量已达上限，请在微信中下载一张近期图片后重试。'
  if (code === 'IMAGE_MEDIA_SAMPLE_UNAVAILABLE') return '暂时无法读取本地图片目录，请确认微信已打开后重试。'
  if (code === 'IMAGE_MEDIA_VERIFICATION_TIMEOUT') return '本次图片检测已超时，可以稍后重新检测。'
  if (code === 'KEY_HELPER_TIMEOUT') return '自动获取图片密钥已超时，请确认微信已打开后重试。'
  if (code === 'NATIVE_IMAGE_MEDIA_INDEX_PENDING') return '正在准备本地图片，稍后可重新检测。'
  if (code === 'ACCOUNT_HANDLE_NOT_OPEN' || code === 'IMAGE_MEDIA_ACCOUNT_ROOT_NOT_FOUND') return '请先连接当前微信账号，再重试。'
  if (code === 'ENGINE_REQUEST_QUEUE_TIMEOUT') return '后台正忙，本次操作尚未开始，请稍后重试。'
  if (code.includes('TIMEOUT')) return '检测超时，请确认微信已打开后重试。'
  if (code === 'ENGINE_DISCONNECTED') return '连接已断开，请等待重新连接后重试。'
  if (code === 'IMAGE_KEY_WORKER_NOT_CONFIGURED' || code === 'IMAGE_KEY_WORKER_START_FAILED') return '自动获取暂不可用，可重试或手动输入。'
  if (code === 'NATIVE_IMAGE_MEDIA_DECRYPT_FAILED' || code === 'IMAGE_MEDIA_VERIFICATION_FAILED') return '图片验证失败，请重新获取密钥后检测。'
  if (code === 'IMAGE_KEY_CLEAR_FAILED') return '清除未完成，请重试。'
  return '操作未完成，请重试；也可以查看检测详情。'
}

export function imageMediaPresentation(state: ImageMediaSettingsState) {
  if (!state.accountId) return { tone: 'neutral', label: '未连接', summary: '连接微信账号后即可设置图片。' }
  if (state.operation) return { tone: 'pending', label: state.operation === 'clear' ? '清除中' : state.operation === 'auto' ? '获取中' : state.operation === 'memory' ? '扫描中' : state.operation === 'manual' ? '保存中' : '检测中', summary:
    state.operation === 'status' ? '正在读取当前设置…' : state.operation === 'clear' ? '正在清除当前账号的图片设置…'
      : state.operation === 'verify' ? '正在检查一张本地图片…' : state.operation === 'manual' ? '正在保存图片设置…'
        : state.operation === 'memory' ? '正在扫描微信进程内存，请在微信中打开几张图片…' : '正在获取当前账号的图片密钥…' }
  const status = state.status
  const code = state.errorCode || status?.errorCode || ''
  if (code === 'ENGINE_REQUEST_QUEUE_TIMEOUT') return { tone: 'neutral', label: '后台繁忙', summary: imageMediaErrorLabel(code) }
  if (status?.enabled && verificationPendingCodes.has(code)) return {
    tone: 'neutral', label: '待验证', summary: `密钥已保存。${imageMediaErrorLabel(code)}`
  }
  if (state.errorCode) return { tone: 'error', label: '失败', summary: imageMediaErrorLabel(state.errorCode) }
  if (!status) return { tone: 'neutral', label: '待检测', summary: '读取设置后显示当前状态。' }
  if (status.verified && status.enabled && status.usable) return { tone: 'ready', label: '可用', summary: '已成功验证图片，聊天中的图片会自动加载。' }
  if (!status.enabled && (!status.errorCode || status.errorCode === 'IMAGE_KEY_NOT_CONFIGURED')) return {
    tone: 'neutral', label: '未设置', summary: '自动获取图片密钥后，即可尝试读取本机的聊天图片。'
  }
  if (status.enabled && !status.errorCode) return {
    tone: 'neutral', label: '已配置', summary: '密钥已保存；如需检查当前图片是否可读，可点击“重新检测”。'
  }
  return { tone: 'error', label: '失败', summary: imageMediaErrorLabel(safeImageMediaCode(status.errorCode)) }
}

/** One operation per mounted account; stale account/unmount results never publish. */
export class ImageMediaSettingsController {
  private revision = 0
  private active: symbol | null = null
  private state: ImageMediaSettingsState = { accountId: '', status: null, operation: null, errorCode: '' }
  private api: ImageMediaApi
  private publish: (state: ImageMediaSettingsState) => void
  private refreshImages: (accountId: string, cleared: boolean) => void
  constructor(api: ImageMediaApi, publish: (state: ImageMediaSettingsState) => void,
    refreshImages: (accountId: string, cleared: boolean) => void) {
    this.api = api; this.publish = publish; this.refreshImages = refreshImages
  }

  selectAccount(accountId: string) {
    this.revision += 1
    this.active = null
    this.state = { accountId, status: null, operation: null, errorCode: '' }
    this.publish(this.state)
  }
  dispose() { this.revision += 1; this.active = null; this.state = { ...this.state, accountId: '' } }

  async run(operation: ImageMediaOperation, input?: ManualImageKey): Promise<void> {
    const accountId = this.state.accountId
    if (!accountId || this.active) return
    if (operation === 'manual' && (!input || !Number.isInteger(input.xorKey) || input.xorKey < 0 || input.xorKey > 255 || !/^[0-9a-fA-F]{32}$/.test(input.aesKeyHex))) {
      this.state = { ...this.state, errorCode: 'IMAGE_KEY_INPUT_INVALID' }; this.publish(this.state); return
    }
    const revision = this.revision
    const request = Symbol(operation)
    this.active = request
    const current = () => revision === this.revision && this.active === request && this.state.accountId === accountId
    this.state = { ...this.state, operation, errorCode: '' }; this.publish(this.state)
    try {
      const status = operation === 'auto' ? await this.api.configureImageKeyAuto(accountId)
        : operation === 'memory' ? await this.api.configureImageKeyMemory(accountId)
          : operation === 'manual' ? await this.api.configureImageKeyManual(accountId, input!.xorKey, input!.aesKeyHex)
            : operation === 'clear' ? await this.api.clearImageKey(accountId)
              : await this.api.getImageStatus(accountId, operation === 'verify')
      // A successful mutation changes persistent account state even after the
      // panel closes. Refresh its original account without publishing stale UI.
      if (operation === 'auto' || operation === 'memory' || operation === 'manual' || operation === 'clear') this.refreshImages(accountId, operation === 'clear')
      if (!current()) return
      this.state = { ...this.state, status }
      if (operation === 'verify') this.refreshImages(accountId, false)
    } catch (reason) {
      if (current()) this.state = { ...this.state, errorCode: safeImageMediaCode(reason,
        operation === 'clear' ? 'IMAGE_KEY_CLEAR_FAILED' : operation === 'status' || operation === 'verify' ? 'IMAGE_MEDIA_STATUS_FAILED' : 'IMAGE_KEY_CONFIGURE_FAILED') }
    } finally {
      if (current()) {
        this.active = null
        this.state = { ...this.state, operation: null }; this.publish(this.state)
      }
    }
  }
}

export function imageMediaQueryKeys(accountId: string) {
  return [['message-media', accountId], ['message-image-bytes', accountId]] as const
}
