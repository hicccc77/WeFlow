import { readProfilePreference } from './profile-preferences.ts'
import type { ApplicationLockStatus } from '../../shared/bridge'

export type ApplicationLockFourState = {
  detected: boolean
  usable: boolean
  enabled: boolean
  verified: boolean
  summary: string
  errorCode?: string
}

/** How the lock opens, in the words the settings and lock screen use. */
export function applicationLockMethodLabel(status: ApplicationLockStatus | null | undefined): string {
  if (!status) return ''
  if (status.helloConfigured && status.passwordConfigured) return 'Windows Hello，密码备用'
  if (status.helloConfigured) return 'Windows Hello'
  if (status.passwordConfigured) return '密码'
  return ''
}

/** Passport KSP does not report whether a key lives in the TPM. */
export function applicationLockHardwareLabel(status: ApplicationLockStatus): string {
  return status.hardwareProtection === 'hardware-backed'
    ? '硬件保护'
    : status.hardwareProtection === 'software-backed'
      ? '软件托管'
      : 'Windows Hello 保护'
}

/** Windows Hello can be offered on this device (now or once set up in Windows). */
export function applicationLockHelloOffered(status: ApplicationLockStatus | null | undefined): boolean {
  return Boolean(status && (status.helloConfigured || status.availability !== 'unsupported-platform'))
}

export function applicationLockFourState(status: ApplicationLockStatus | null | undefined): ApplicationLockFourState {
  if (!status) {
    return {
      detected: false,
      usable: false,
      enabled: false,
      verified: false,
      summary: '正在读取应用锁状态'
    }
  }
  const method = applicationLockMethodLabel(status)
  return {
    detected: status.detected,
    usable: status.usable,
    enabled: status.enabled,
    verified: status.verified,
    errorCode: status.errorCode || undefined,
    summary: status.enabled
      ? status.locked
        ? `应用已锁定 · ${method}`
        : status.verified
          ? `已解锁 · ${method}`
          : `应用锁已启用 · ${method}`
      : status.helloAvailable
        ? '尚未启用，可使用 Windows Hello 或密码'
        : '尚未启用，可使用密码'
  }
}

export function applicationLockErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  const code = raw.match(/APP_LOCK(?:ED|_[A-Z_]+)|UPDATE_OPERATION_GATE/)?.[0] ?? raw
  switch (code) {
    case 'APP_LOCK_USER_CANCELED': return '已取消 Windows Hello 验证'
    case 'APP_LOCK_UNSUPPORTED_PLATFORM': return '当前平台不提供 Windows Hello，请使用密码'
    case 'APP_LOCK_PROVIDER_UNAVAILABLE': return 'Windows Hello 当前不可用，请确认已在系统设置中设置 PIN 或人脸/指纹'
    case 'APP_LOCK_NOT_PROVISIONED': return '应用锁尚未启用'
    case 'APP_LOCK_ALREADY_PROVISIONED': return '应用锁已经启用'
    case 'APP_LOCK_CONFIG_AUTHENTICATION_FAILED': return '受保护配置校验失败'
    case 'APP_LOCK_CONFIG_ENVELOPE_INVALID': return '受保护配置文件状态异常'
    case 'APP_LOCK_CONFIG_ENVELOPE_MISSING': return '受保护配置文件缺失'
    case 'APP_LOCK_DEVICE_STATE_MISSING': return 'Windows Hello 设备绑定记录缺失'
    case 'APP_LOCK_PROVIDER_ENVELOPE_MISSING': return 'Windows Hello 包裹信封缺失'
    case 'APP_LOCK_PROVIDER_KEY_MISSING': return 'Windows Hello 私钥状态异常'
    case 'APP_LOCK_PROVIDER_KEY_CONFLICT': return 'Windows Hello 私钥名称已被占用'
    case 'APP_LOCK_PROVIDER_ENVELOPE_INVALID': return 'Windows Hello 包裹信封状态异常'
    case 'APP_LOCK_PROVIDER_BINDING_MISMATCH': return 'Windows Hello 设备绑定不匹配'
    case 'APP_LOCK_PROVIDER_STATE_INCONSISTENT': return 'Windows Hello 设备状态不一致'
    case 'APP_LOCK_UNLOCK_MATERIAL_INVALID': return 'Windows Hello 解锁材料状态异常'
    case 'APP_LOCK_PLATFORM_OPERATION_FAILED': return 'Windows Hello 操作失败'
    case 'APP_LOCK_CONFIGURATION_INVALID': return '应用锁配置不符合版本约束'
    case 'APP_LOCK_RANDOM_SOURCE_FAILED': return '系统随机源暂时不可用'
    case 'APP_LOCK_PERSISTENCE_FAILED': return '应用锁配置写入失败'
    case 'APP_LOCK_PASSWORD_TOO_SHORT': return '密码至少需要 8 个字符'
    case 'APP_LOCK_PASSWORD_TOO_LONG': return '密码不能超过 128 个字符'
    case 'APP_LOCK_PASSWORD_INVALID_CHARACTERS': return '密码不能包含换行等控制字符，开头和结尾也不能是空格'
    case 'APP_LOCK_PASSWORD_TOO_SIMPLE': return '密码过于简单，请不要只重复一个字符或使用 12345678 这类连续字符'
    case 'APP_LOCK_PASSWORD_INCORRECT': return '密码不正确'
    case 'APP_LOCK_PASSWORD_THROTTLED': return '尝试次数过多，请稍后再试'
    case 'APP_LOCK_PASSWORD_RECORD_INVALID': return '密码记录已损坏，请用 Windows Hello 解锁，或重置应用锁'
    case 'APP_LOCK_PASSWORD_NOT_CONFIGURED': return '还没有设置应用锁密码'
    case 'APP_LOCK_PASSWORD_ALREADY_SET': return '已经设置过密码'
    case 'APP_LOCK_PASSWORD_STORE_UNAVAILABLE': return '本机安全存储暂时不可用，无法保存或验证密码'
    case 'APP_LOCK_HELLO_NOT_CONFIGURED': return '应用锁没有使用 Windows Hello'
    case 'APP_LOCK_HELLO_ALREADY_SET': return '已经启用了 Windows Hello'
    case 'APP_LOCK_LAST_METHOD': return '至少要保留一种解锁方式；不再需要时请关闭应用锁'
    case 'APP_LOCK_VERIFICATION_REQUIRED': return '请先输入当前密码或通过 Windows Hello 验证'
    case 'APP_LOCK_RESET_KEYS_FAILED': return '无法删除已保存的密钥，应用锁保持不变，请稍后重试'
    case 'APP_LOCK_RESET_CONFIRMATION_REQUIRED': return '需要确认后才能重置'
    case 'APP_LOCK_REQUEST_INVALID': return '应用锁请求无效'
    case 'APP_LOCK_ACCOUNT_CLOSE_FAILED': return '无法关闭当前账号，请稍后重试'
    case 'APP_LOCK_WORKER_START_FAILED': return '后台服务启动失败，请重新打开 WeFlow-Lite'
    case 'APP_LOCKED': return '请先解锁 WeFlow-Lite'
    case 'UPDATE_OPERATION_GATE': return '完成 WeFlow-Lite 更新后再使用应用锁'
    default: return code || 'APP_LOCK_OPERATION_FAILED'
  }
}

export function shouldShowApplicationLock(status: ApplicationLockStatus | null | undefined): boolean {
  return status?.enabled === true && status.locked === true
}

// Application lock is opt-in; a startup that cannot even fetch the status
// (busy engine, timeout) must not lock out users who never enabled it. The
// last known enabled flag is cached so real users still fail closed.
const APPLICATION_LOCK_ENABLED_CACHE_KEY = 'weflow-lite.application-lock.enabled-v1'

export function rememberApplicationLockEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(APPLICATION_LOCK_ENABLED_CACHE_KEY, enabled ? '1' : '0')
  } catch {
    // Storage unavailable; gating falls back to live status only.
  }
}

export function cachedApplicationLockEnabled(): boolean {
  try {
    return readProfilePreference(localStorage, APPLICATION_LOCK_ENABLED_CACHE_KEY) === '1'
  } catch {
    return false
  }
}
