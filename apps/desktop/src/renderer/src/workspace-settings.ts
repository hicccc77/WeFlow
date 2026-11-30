import type { HttpApiStatus, HttpApiUpdate } from '../../shared/http-api'

/** Settings page sections, in navigation order. */
export const WORKSPACE_SETTINGS_SECTIONS = [
  { id: 'general', group: '基础', label: '通用', description: '开机自启动，以及点击关闭按钮时 WeFlow-Lite 怎么做。' },
  { id: 'notifications', group: '基础', label: '通知', description: '新消息弹窗、显示位置、哪些会话提醒，以及任务完成提醒。' },
  { id: 'appearance', group: '基础', label: '外观', description: '浅色、深色或跟随系统，以及聊天里引用消息的样式，点一下立即生效。' },
  { id: 'accounts', group: '基础', label: '账号与数据库', description: '当前微信账号、数据位置，以及数据库和图片密钥。' },
  { id: 'media', group: '功能', label: '媒体与本地语音', description: '从微信补齐缺失媒体，以及语音转文字用的本地模型。' },
  { id: 'retention', group: '功能', label: '数据保护', description: '为会话开启防撤回，为账号开启朋友圈防删除。' },
  { id: 'agent', group: '功能', label: 'AI 与记忆', description: '连接模型服务，设置记忆范围和工具权限。' },
  { id: 'network', group: '功能', label: '网络代理', description: 'AI 请求走系统代理、直连，或指定的代理。' },
  { id: 'integrations', group: '功能', label: '接口与集成', description: '让脚本、外部工具和其他 AI 客户端使用 WeFlow-Lite 的数据。' },
  { id: 'security', group: '维护', label: '安全与隐私', description: '应用锁：打开 WeFlow-Lite 前先验证身份。' },
  { id: 'storage', group: '维护', label: '存储空间', description: 'WeFlow-Lite 在这台电脑上占了多少空间、分别是什么，以及清理可以重新生成的缓存。' },
  { id: 'about', group: '维护', label: '关于与更新', description: '版本与更新、后台组件状态，以及运行日志。' }
] as const

export type WorkspaceSettingsPage = typeof WORKSPACE_SETTINGS_SECTIONS[number]['id']

/**
 * Deep links to one card inside a section. Removed license links resolve
 * to About without mounting an activation or entitlement card.
 */
export const WORKSPACE_SETTINGS_ANCHORS = {
  'app-lock': 'security',
  components: 'about',
  keys: 'accounts',
  'local-voice': 'media',
  'media-cdn': 'media',
  'moments-anti-delete': 'retention',
  'http-api': 'integrations',
  mcp: 'integrations',
  'network-proxy': 'network',
  'agent-models': 'agent',
  'agent-tools': 'agent',
  'ai-summary': 'agent'
} as const satisfies Record<string, WorkspaceSettingsPage>

export type WorkspaceSettingsAnchor = keyof typeof WORKSPACE_SETTINGS_ANCHORS
export type LegacyWorkspaceSettingsSection = 'protection' | 'advanced' | 'license'

/** Anything navigation may request: a section or a card inside one. */
export type WorkspaceSettingsSection = WorkspaceSettingsPage | WorkspaceSettingsAnchor | LegacyWorkspaceSettingsSection

/** Resolves a navigation request to the section to show and the card to reveal. */
export function resolveSettingsSection(requested: WorkspaceSettingsSection | null | undefined):
  { section: WorkspaceSettingsPage; anchor: WorkspaceSettingsAnchor | null } | null {
  if (!requested) return null
  if (requested === 'advanced' || requested === 'license') return { section: 'about', anchor: null }
  if (requested === 'protection') return { section: 'security', anchor: null }
  if (Object.hasOwn(WORKSPACE_SETTINGS_ANCHORS, requested)) {
    const anchor = requested as WorkspaceSettingsAnchor
    return { section: WORKSPACE_SETTINGS_ANCHORS[anchor], anchor }
  }
  return WORKSPACE_SETTINGS_SECTIONS.some(item => item.id === requested)
    ? { section: requested as WorkspaceSettingsPage, anchor: null }
    : null
}

/** Stopping uses the last authoritative config, never an unfinished settings draft. */
export function httpApiSettingsUpdate(enabled: boolean, status: Pick<HttpApiStatus, 'port' | 'pushEnabled' | 'lan'>,
  draft: { port: string; pushEnabled: boolean; lan: boolean; accessToken: string }): HttpApiUpdate {
  if (!enabled) return { enabled: false, port: status.port, pushEnabled: status.pushEnabled, lan: status.lan }
  const port = Number(draft.port)
  if (draft.port.trim() !== draft.port || !/^[0-9]{1,5}$/u.test(draft.port) || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('HTTP_API_PORT_INVALID')
  }
  return { enabled: true, port, pushEnabled: draft.pushEnabled, lan: draft.lan,
    ...(draft.accessToken ? { accessToken: draft.accessToken } : {}) }
}

/**
 * The diagnostics service is not live yet, so its consent switch stays out of
 * Settings: shown now, it would read as a working option. Turn this on (and
 * mention it in the 安全与隐私 description again) once uploads are accepted.
 */
export const COMPATIBILITY_DIAGNOSTICS_AVAILABLE: boolean = false

export function diagnosticConsent(enabled: boolean) {
  return {
    decision: enabled ? 'granted' as const : 'revoked' as const,
    categories: enabled ? ['compatibility'] : [],
    consentVersion: 'telemetry-v1'
  }
}

// Settings never interpolate raw IPC exceptions, which may contain paths or credentials.
export function workspaceSettingsError(reason: unknown, fallback: string): string {
  const message = reason instanceof Error ? reason.message : ''
  return message.match(/\b(?:IMAGE_(?:KEY|MEDIA)|NOTIFICATION|TELEMETRY|LICENSE|APP_LOG|LAUNCH_AT_STARTUP)_[A-Z_]+\b/)?.[0] ?? fallback
}

/**
 * Image keys as WeFlow, 密语 and WCD show them: XOR is always hexadecimal
 * (`0x5C` or `5C`), AES is its 16 key characters. The two lengths cannot be
 * confused, so a 32-digit hex dump of the same 16 bytes is still accepted.
 */
export function parseImageKeyInput(xor: string, aes: string): { xorKey: number; aesKeyHex: string } | null {
  const xorDigits = /^(?:0x)?([0-9a-f]{1,2})$/i.exec(xor)?.[1]
  if (!xorDigits) return null
  const xorKey = Number.parseInt(xorDigits, 16)
  if (/^[\x21-\x7e]{16}$/.test(aes)) {
    return { xorKey, aesKeyHex: Array.from(aes, character => character.charCodeAt(0).toString(16).padStart(2, '0')).join('') }
  }
  if (!/^[0-9a-fA-F]{32}$/.test(aes)) return null
  return { xorKey, aesKeyHex: aes }
}
