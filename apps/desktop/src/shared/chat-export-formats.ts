export const CHAT_EXPORT_FORMATS = [
  { id: 'xlsx', extension: 'xlsx', name: 'Excel 表格', description: '可直接用 Excel 打开，适合筛选和整理消息。' },
  { id: 'html', extension: 'html', name: '网页文档', description: '用浏览器阅读，适合离线查看和分享记录。' },
  { id: 'markdown', extension: 'md', name: 'Markdown 文档', description: '适合笔记软件、归档与二次编辑。' },
  { id: 'txt', extension: 'txt', name: '纯文本', description: '便于搜索和阅读的轻量文本。' },
  { id: 'json', extension: 'json', name: 'JSON 数据', description: '每条消息的发送人、时间、类型、正文和附件分字段保存，适合用程序读取和处理。' },
  { id: 'chatlab-json', extension: 'json', name: 'ChatLab JSON', description: '用于兼容 ChatLab 的聊天分析工具；附件另存，按配套清单中的消息序号对应。' },
  { id: 'chatlab-jsonl', extension: 'jsonl', name: 'ChatLab 逐行 JSON', description: '每行一条记录，适合流式处理；附件另存，按清单中的消息序号对应。' },
  { id: 'arkme-json', extension: 'json', name: 'Arkme JSON', description: '用于 Arkme 兼容工具。' },
  { id: 'sql', extension: 'sql', name: 'SQL 数据脚本', description: '导出消息建表与插入语句。' },
  { id: 'weclone', extension: 'csv', name: 'WeClone 训练数据', description: '用于 WeClone 数据处理流程；包含私人聊天内容，请谨慎分享。' }
] as const

/**
 * Formats the engines still write but pickers no longer offer: existing schedules and
 * API callers keep working, and a schedule that has one can still drop it.
 */
export const CHAT_EXPORT_RETIRED_FORMATS: ReadonlySet<string> = new Set(['arkme-json'])
export const CHAT_EXPORT_OFFERED_FORMATS = CHAT_EXPORT_FORMATS.filter(format => !CHAT_EXPORT_RETIRED_FORMATS.has(format.id))
