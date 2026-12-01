import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CHAT_EXPORT_ATTEMPT_STATES, type ChatExportAttemptRecord } from '../../../../../shared/chat-export-attempt'

/**
 * Durable preparation attempts of scheduled exports. A retry whose reply is
 * lost stays "unknown": it must be read back before any further retry.
 */
export function useChatExportAttempts(accountId: string) {
  const [schedule, setSchedule] = useState(''), [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false), [unknownAttempt, setUnknownAttempt] = useState(''), [notice, setNotice] = useState('')
  const pending = useRef(false), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const query = useQuery({ queryKey: ['chat-export-attempts', accountId, filter], enabled: Boolean(accountId), retry: false,
    staleTime: Infinity, gcTime: 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: () => window.weflowLite.jobs.listChatExportAttempts({ accountId, scheduleId: filter, limit: 100 }) })
  const operate = async (record: ChatExportAttemptRecord, retry: boolean) => {
    if (pending.current || (retry && Boolean(unknownAttempt))) return
    pending.current = true; setBusy(true); setNotice('')
    try {
      const result = retry
        ? await window.weflowLite.jobs.retryChatExportAttempt({ accountId, attemptId: record.attemptId, expectedRevision: record.revision })
        : await window.weflowLite.jobs.getChatExportAttempt({ accountId, attemptId: record.attemptId })
      if (!mounted.current) return
      if (unknownAttempt === record.attemptId) setUnknownAttempt('')
      setNotice(`${retry ? '重试请求已保存，仍使用原执行 ID 和时间窗口' : '已按原执行 ID 读回'}：${CHAT_EXPORT_ATTEMPT_STATES[result.state]}。`)
      await query.refetch()
    } catch (error) {
      if (!mounted.current) return
      if (retry) setUnknownAttempt(record.attemptId)
      setNotice(`${retry ? '重试结果尚未确认；先读回原记录，不会自动重发' : '读回失败，请保留原执行 ID'}：${error instanceof Error ? error.message : '读取出错'}`)
    } finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  const applyFilter = () => { if (filter === schedule.trim()) void query.refetch(); else setFilter(schedule.trim()) }
  return { query, schedule, setSchedule, applyFilter, busy, unknownAttempt, notice, operate }
}
