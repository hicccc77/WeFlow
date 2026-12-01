// 从微信补齐缺失媒体 (media.cdn.download, contract media-cdn-download-2026-10-19-r1 §6/§7).
// Renderer ↔ Main shapes; Main validates them again before Engine frames 142-144.

export const CDN_FETCH_KINDS = ['original_image', 'video', 'file', 'live_clip'] as const
export type AlphaCdnFetchKind = typeof CDN_FETCH_KINDS[number]

export type AlphaCdnMediaFetchRequest =
  | { scope: 'single'; conversationId: string; mutationLocator: string; kind: AlphaCdnFetchKind }
  /** Exclusive Unix-ms bounds as decimal strings; `kinds` empty means all four. */
  | { scope: 'conversation'; conversationId: string; afterUnixMs?: string; beforeUnixMs?: string; kinds: AlphaCdnFetchKind[] }

export const CDN_FETCH_STATES = ['queued', 'scanning', 'downloading', 'completed', 'failed', 'canceled'] as const
export type AlphaCdnMediaFetchState = typeof CDN_FETCH_STATES[number]

export type AlphaCdnMediaFetchFailure = { mutationLocator: string; kind: AlphaCdnFetchKind; errorCode: string }
export type AlphaCdnMediaFetchIssueCount = { kind: AlphaCdnFetchKind; errorCode: string; count:number }
export type AlphaCdnMediaFetchStatus = {
  jobId: string
  state: AlphaCdnMediaFetchState
  found: number
  completed: number
  alreadyLocal: number
  unavailable: number
  failed: number
  bytesDone: number
  bytesTotal: number
  /** Job-level failure (license, login material, component, …); '' otherwise. */
  errorCode: string
  /** The first 50 items that could not be filled. */
  failures: AlphaCdnMediaFetchFailure[]
  /** All causes, independent of the first 50 examples. Absent in older hosts. */
  issueCounts?: AlphaCdnMediaFetchIssueCount[]
}

export const CDN_FETCH_KIND_LABELS: Record<AlphaCdnFetchKind, string> = {
  original_image: '清晰图片', video: '视频', file: '文件', live_clip: '实况视频'
}

export function cdnFetchFinished(state: AlphaCdnMediaFetchState): boolean {
  return state === 'completed' || state === 'failed' || state === 'canceled'
}

/** Human text for an Engine / component code; unknown codes keep the code for diagnosis. */
export function cdnFetchErrorLabel(code: string): string {
  if (code === 'CDN_SERVER_REJECTED_N5103059') return '微信服务器拒绝了这项媒体下载，可能已过期（返回码 -5103059）'
  const rejected = code.match(/^CDN_SERVER_REJECTED_([NP])(\d{1,12})$/u)
  if (rejected) return `微信服务器拒绝了下载请求（返回码 ${rejected[1] === 'N' ? '-' : ''}${rejected[2]}）`
  switch (code) {
    case 'CDN_REMOTE_MEDIA_GONE': return '云端明确返回资源已失效或清理（HTTP 410）'
    case 'NATIVE_CDN_MEDIA_SOURCE_MISSING': return '消息原始下载信息缺失，无法索引下载链接'
    case 'NATIVE_CDN_MEDIA_SOURCE_INVALID': return '消息原始信息无法解析，无法索引下载链接'
    case 'NATIVE_CDN_MEDIA_DOWNLOAD_INFO_MISSING': return '消息没有保留下载链接，无法发起下载'
    case 'NATIVE_CDN_MEDIA_DOWNLOAD_INFO_INVALID': return '消息的下载信息不完整或无效，无法发起下载'
    case 'CDN_MEDIA_OTHER_FAILURES': return '其他未补齐原因，请导出日志查看上下文'
    case 'CDN_MEDIA_CAUSE_UNAVAILABLE': return '当前组件未返回这些项目的详细原因'
    case 'component.version_rollback': return '当前媒体组件版本过旧，请更新下载组件'
    case 'LICENSE_FEATURE_REQUIRED': return '需要「微信媒体补齐」授权'
    case 'CDN_MEDIA_UNSUPPORTED': return '当前数据组件版本不支持从微信补齐，请更新 Alpha'
    case 'CDN_MEDIA_PLATFORM_UNSUPPORTED': return '当前媒体下载组件不可用，请更新 Alpha'
    case 'CDN_MEDIA_FETCH_ACTIVE': return '本账号已有一个补齐任务在进行'
    case 'CDN_MEDIA_FETCH_LIMIT': return '同时进行的下载太多，请稍后再试'
    case 'CDN_MEDIA_FETCH_NOT_FOUND': return '补齐任务已结束或已过期'
    case 'CDN_MEDIA_FETCH_ABANDONED': return '补齐任务长时间无人查看，已停止'
    case 'CDN_MEDIA_REQUEST_INVALID': return '补齐请求无效'
    case 'CDN_MEDIA_TOO_LARGE': return '文件过大，未下载'
    case 'ACCOUNT_HANDLE_NOT_OPEN': return '账号数据未打开'
    case 'ACCOUNT_SWITCHED': return '已切换账号，补齐已停止'
    case 'APP_LOCK_LOCKED': return '应用已锁定，补齐已停止'
    case 'CDN_LOGIN_MATERIAL_MISSING': return '本机没有找到微信登录信息，请先在这台电脑登录微信'
    case 'CDN_ACCOUNT_NOT_CURRENT_LOGIN': return '这台电脑上最近登录的微信不是该账号'
    case 'CDN_ROUTE_EXPIRED': return '微信下载线路已过期，请重新打开微信后再试'
    case 'CDN_SERVER_REJECTED': return '微信服务器拒绝了下载请求'
    case 'CDN_NETWORK_FAILED': return '连接微信服务器失败'
    case 'CDN_PROTOCOL_INVALID': return '下载请求或响应未通过协议校验'
    case 'CDN_SESSION_LIMIT': return '下载会话已用完，请稍后再试'
    case 'CDN_MEDIA_FETCH_WINDOW_EXPIRED': return '本次补齐已达到运行时间上限，可重新开始；已下载的内容会保留'
    case 'NATIVE_CDN_MEDIA_NOT_AVAILABLE': return '这条消息没有可下载的微信媒体'
    case 'NATIVE_CDN_MEDIA_PLAN_EXPIRED': return '下载计划已过期'
    case 'NATIVE_CDN_MEDIA_RANGE_INVALID': return '下载数据不连续'
    case 'NATIVE_CDN_MEDIA_INTEGRITY_FAILED': return '下载内容校验失败'
    case 'NATIVE_CDN_MEDIA_LIMIT': return '本机正在进行的下载太多'
    case 'NATIVE_CDN_MEDIA_FAILED': return '读取或处理本地媒体失败'
    case 'NATIVE_CDN_MEDIA_PLAN_FAILED': return '读取下载所需的消息失败'
    case 'NATIVE_CDN_MEDIA_SCAN_FAILED': return '扫描待补齐消息失败'
    case 'NATIVE_CDN_MEDIA_APPEND_FAILED': return '写入下载临时文件失败'
    case 'NATIVE_CDN_MEDIA_COMMIT_FAILED': return '校验或保存下载内容失败'
    case 'NATIVE_CDN_MEDIA_STAGING_FAILED': return '无法读写下载临时文件，请检查存储空间和目录权限'
    case 'NATIVE_CDN_MEDIA_PUBLISH_FAILED': return '保存下载内容失败，请检查存储空间和目录权限'
    case 'NATIVE_CDN_MEDIA_ROW_NOT_FOUND': return '下载对应的消息已无法找到'
    case 'NATIVE_CDN_MEDIA_LOCATOR_UNAVAILABLE': return '无法定位下载对应的消息'
    case 'NATIVE_IMAGE_ACCOUNT_ROOT_NOT_FOUND': return '找不到当前账号的数据目录，请检查数据位置'
    case 'NATIVE_QUERY_HANDLE_STALE': return '账号连接已失效，请重新连接账号'
    case 'NATIVE_QUERY_NOT_CONFIGURED': return '当前数据组件不可用，请更新 Alpha'
    case 'NATIVE_QUERY_SOURCE_UNAVAILABLE': return '当前账号的消息数据库暂时无法读取'
    case 'NATIVE_QUERY_DATABASE_KEY_INVALID': return '无法解密当前账号的消息数据库，请重新连接账号'
    case 'NATIVE_QUERY_SCHEMA_UNSUPPORTED': return '当前微信消息数据库的结构尚未兼容'
    case 'NATIVE_QUERY_RESULT_TOO_LARGE': return '本页消息内容过大，请缩小补齐的日期范围'
    case 'NATIVE_QUERY_RESULT_INVALID': return '消息读取结果无效'
    case 'NATIVE_QUERY_INTERNAL': return '读取当前账号的消息失败'
    case 'component.not_configured': return '「微信媒体补齐」组件尚未安装'
    case 'component.platform_unsupported': return '当前平台没有可用的媒体补齐组件'
    case 'component.downloading': return '正在下载「微信媒体补齐」组件'
    case 'component.not_entitled': return '当前授权不包含「微信媒体补齐」'
    case 'component.rate_limited': return '授权服务请求过于频繁，请稍后再试'
    case 'component.locked': return '应用已锁定'
    default: return code ? `补齐失败（${code}）` : '补齐失败'
  }
}

export type CdnIssueCategory='remote_gone'|'download_invalid'|'link_unavailable'|'network'|'local_storage'|'server_rejected'|'protocol'|'other'
export function cdnIssueCategory(code:string):CdnIssueCategory {
  if(code==='CDN_REMOTE_MEDIA_GONE')return 'remote_gone'
  if(code==='NATIVE_CDN_MEDIA_INTEGRITY_FAILED')return 'download_invalid'
  if(['NATIVE_CDN_MEDIA_NOT_AVAILABLE','NATIVE_CDN_MEDIA_SOURCE_MISSING','NATIVE_CDN_MEDIA_SOURCE_INVALID','NATIVE_CDN_MEDIA_DOWNLOAD_INFO_MISSING','NATIVE_CDN_MEDIA_DOWNLOAD_INFO_INVALID','NATIVE_CDN_MEDIA_LOCATOR_UNAVAILABLE','NATIVE_CDN_MEDIA_ROW_NOT_FOUND'].includes(code))return 'link_unavailable'
  if(code==='CDN_NETWORK_FAILED')return 'network'
  if(['NATIVE_CDN_MEDIA_STAGING_FAILED','NATIVE_CDN_MEDIA_PUBLISH_FAILED','NATIVE_CDN_MEDIA_APPEND_FAILED'].includes(code))return 'local_storage'
  if(/^CDN_SERVER_REJECTED(?:_[NP]\d{1,12})?$/.test(code))return 'server_rejected'
  if(['CDN_PROTOCOL_INVALID','NATIVE_CDN_MEDIA_RANGE_INVALID'].includes(code))return 'protocol'
  return 'other'
}
export const CDN_ISSUE_CATEGORY_LABELS:Record<CdnIssueCategory,string>={
  remote_gone:'云端已失效或清理',download_invalid:'可下载，解析或校验失败',link_unavailable:'无法索引下载链接',
  network:'网络连接失败',local_storage:'本机保存失败',server_rejected:'云端拒绝，清理状态未确认',protocol:'下载请求或响应异常',other:'其他原因'
}
