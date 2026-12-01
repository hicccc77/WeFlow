// Automatic database-key copy and budget per platform. Windows reads the key
// from the WeChat that is already logged in. macOS follows WeFlow-X: the key
// is produced when WeChat logs in, so the user must start from a logged-out
// WeChat, authorize once as administrator, then log in while WeFlow-Lite waits.

export type AutoDatabaseKeyCopy = {
  /** Subtitle under the onboarding step title. */
  intro: string
  /** Ordered steps shown before the user starts; absent when one line is enough. */
  steps?: readonly string[]
  /** Progress text while the onboarding connection runs. */
  busy: string
  /** Hint under the settings group title. */
  hint: string
  /** Row description while a settings acquisition runs. */
  settingsBusy: string
}

/** macOS waits through the administrator prompt and the user's login. */
export const MAC_DATABASE_KEY_WAIT_SECONDS = 300

export function isMacDatabaseKeyFlow(platform: string | undefined): boolean {
  return platform === 'darwin'
}

/** Seconds the desktop asks the engine to wait for one automatic acquisition. */
export function databaseKeyAcquisitionSeconds(platform: string | undefined, otherPlatformSeconds: number): number {
  return isMacDatabaseKeyFlow(platform) ? MAC_DATABASE_KEY_WAIT_SECONDS : otherPlatformSeconds
}

const MAC_STEPS = [
  '微信保持打开，但先退出登录；或彻底退出后重新打开，停在登录界面。',
  '选择数据目录后点击“连接微信”，在系统授权框中输入 Mac 登录密码。',
  '授权通过后，在微信中登录该账号，并在手机上确认登录。',
  '等待密钥验证与数据库连接完成。',
] as const

const WINDOWS_COPY: AutoDatabaseKeyCopy = {
  intro: '保持电脑版微信登录，选择要连接的账号。',
  busy: '正在连接微信，请保持微信登录…',
  hint: '保持电脑版微信登录，再点“自动获取”。获取后密钥由本机加密保存，只用于读取当前账号的数据。',
  settingsBusy: '正在获取并验证，可能需要几分钟，请保持微信登录。',
}

const MAC_COPY: AutoDatabaseKeyCopy = {
  intro: '先让电脑版微信停在登录界面，按以下步骤连接。',
  steps: MAC_STEPS,
  busy: '等待系统授权，授权后请在电脑版微信中登录该账号…',
  hint: '请先让微信停在未登录状态。点击“自动获取”后输入一次 Mac 登录密码，再在微信中登录该账号；获取后密钥由本机加密保存，只用于读取当前账号的数据。',
  settingsBusy: '等待系统授权与微信登录，最长约 5 分钟。授权后请在微信中登录该账号。',
}

export function autoDatabaseKeyCopy(platform: string | undefined): AutoDatabaseKeyCopy {
  return isMacDatabaseKeyFlow(platform) ? MAC_COPY : WINDOWS_COPY
}

/**
 * Text for one progress step reported by the engine. Keys are stable; an
 * unknown key falls back to a neutral line rather than showing raw text.
 */
export function databaseKeyProgressText(messageKey: string, platform: string | undefined): string {
  const mac = isMacDatabaseKeyFlow(platform)
  switch (messageKey) {
    case 'key.progress.discovering': return '正在查找微信进程…'
    case 'key.progress.scanning': return mac ? '正在准备取钥…' : '正在扫描微信内存并验证密钥…'
    case 'key.progress.admin_authorization': return '等待系统授权：请在弹出的密码框中输入 Mac 登录密码…'
    case 'key.progress.waiting_for_login': return mac ? '等待微信登录：请在电脑版微信中登录该账号，并在手机上确认。' : '正在等待微信数据…'
    case 'key.progress.verifying': return '正在验证密钥…'
    case 'key.progress.sealing': return '正在保存密钥…'
    case 'key.progress.completed': return '密钥已获取。'
    default: return '正在获取数据库密钥…'
  }
}
