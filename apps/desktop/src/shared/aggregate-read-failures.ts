export type AggregateReadFailure = { code: string; count: number }
export const AGGREGATE_READ_FAILURE_LABELS: Readonly<Record<string, string>> = {
  NATIVE_AGGREGATE_BUDGET_EXCEEDED: '读取超时',
  NATIVE_QUERY_BUDGET_EXCEEDED: '读取超时',
  NATIVE_QUERY_SOURCE_UNAVAILABLE: '数据源暂不可读',
  NATIVE_QUERY_DATABASE_KEY_INVALID: '数据库密钥不匹配',
  NATIVE_QUERY_SCHEMA_UNSUPPORTED: '数据库结构不兼容',
  NATIVE_QUERY_RESULT_TOO_LARGE: '结果超过容量限制',
  NATIVE_QUERY_RESULT_INVALID: '返回数据无效',
  NATIVE_QUERY_REQUEST_INVALID: '读取参数无效',
  NATIVE_QUERY_NOT_CONFIGURED: '数据库尚未就绪',
  NATIVE_WCDB_MESSAGES_FAILED: '数据库读取失败',
  NATIVE_QUERY_INTERNAL: '读取组件异常'
}

export function aggregateReadFailureNotice(reasons: readonly AggregateReadFailure[] | undefined): string {
  if (!reasons?.length) return ''
  const counts = new Map<string, number>()
  for (const reason of reasons) {
    const label = AGGREGATE_READ_FAILURE_LABELS[reason.code]
    if (label) counts.set(label, (counts.get(label) ?? 0) + reason.count)
  }
  return [...counts].map(([label, count]) => `${label} ${count.toLocaleString('zh-CN')} 个`).join('，')
}
