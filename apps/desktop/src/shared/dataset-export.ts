/**
 * 朋友圈 and 其他资料 exports (alpha-wcdb moment-export-v1 and record-export-v1):
 * export-center jobs started through Engine frames 135 and 136 and then listed,
 * watched and canceled like chat jobs. The data owner reads, downloads and writes;
 * these are the ids the desktop offers and Main validates against.
 */
import type { GeneralRecordCategory } from './general-records.ts'

export type ExportJobKind = 'chat' | 'moments' | 'records'

export const MOMENT_EXPORT_FORMATS = [
  { id: 'html', name: 'HTML 网页', extension: 'html', description: '像朋友圈一样排版，离线打开即可浏览图片、视频和实况图，含点赞与评论。' },
  { id: 'json', name: 'JSON', extension: 'json', description: '结构化数据：作者、时间、正文、位置、链接、点赞与评论的人和每个媒体文件的保存结果。' },
  { id: 'markdown', name: 'Markdown', extension: 'md', description: '按条排列的纯文本，图片以相对路径引用，适合笔记软件。' },
  { id: 'txt', name: '纯文本', extension: 'txt', description: '最简单的文字记录，媒体只列出文件名。' }
] as const
export type MomentExportFormat = typeof MOMENT_EXPORT_FORMATS[number]['id']

/** Files a moments export can save into its media folder. */
export const MOMENT_EXPORT_MEDIA_KINDS = ['image', 'video', 'live_photo'] as const
export type MomentExportMediaKind = typeof MOMENT_EXPORT_MEDIA_KINDS[number]
export const MOMENT_MEDIA_LABELS: Record<MomentExportMediaKind, string> = { image: '图片', video: '视频', live_photo: '实况图' }

/** At most this many authors per export. */
export const MOMENT_EXPORT_MAX_AUTHORS = 500

export type MomentExportRequest = {
  accountId: string
  format: MomentExportFormat
  /** An existing absolute directory; the job creates its own new folder inside. */
  outputDirectory: string
  /** Internal usernames; empty exports everyone's posts. */
  usernames: string[]
  keyword?: string
  /** Inclusive Unix-ms bounds; omitted means unbounded. */
  range?: { startTimeUnixMs?: string; endTimeUnixMs?: string }
  media: MomentExportMediaKind[]
}

export const RECORD_EXPORT_FORMATS = [
  { id: 'xlsx', name: 'Excel 表格', extension: 'xlsx', description: '每个分类一个工作簿，带表头筛选，适合查看和统计。' },
  { id: 'csv', name: 'CSV', extension: 'csv', description: '逗号分隔文本，可用 Excel 或其他表格软件打开。' },
  { id: 'json', name: 'JSON', extension: 'json', description: '每条记录的原始字段和页面上的文字，适合程序处理。' }
] as const
export type RecordExportFormat = typeof RECORD_EXPORT_FORMATS[number]['id']

/** Ids a filtered selection may carry per category (general-records-v1 returns at most this many). */
export const RECORD_EXPORT_MAX_SELECTED = 20_000

/** One category: every record, or exactly the page's filtered records by id. */
export type RecordExportSelection = { category: GeneralRecordCategory; recordIds?: string[] }

export type RecordExportRequest = {
  accountId: string
  format: RecordExportFormat
  outputDirectory: string
  categories: RecordExportSelection[]
}

export type DatasetExportBridge = {
  startMoments(request: MomentExportRequest): Promise<{ jobId: string }>
  startRecords(request: RecordExportRequest): Promise<{ jobId: string }>
}
