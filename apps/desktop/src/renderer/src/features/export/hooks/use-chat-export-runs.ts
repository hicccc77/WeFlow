import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

type HistoryRequest = { kind: 'list'; scheduleId: string; revision: number } | { kind: 'get'; runId: string; revision: number }

/** Scheduled-export runs of one account: list, exact read-back by run id, and reveal. */
export function useChatExportRuns(accountId: string) {
  const [schedule, setSchedule] = useState(''), [run, setRun] = useState('')
  const [request, setRequest] = useState<HistoryRequest>({ kind: 'list', scheduleId: '', revision: 0 })
  const [revealing, setRevealing] = useState(false), [revealNotice, setRevealNotice] = useState('')
  const revealPending = useRef(false), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const query = useQuery({ queryKey: ['chat-export-run-history', accountId, request], enabled: Boolean(accountId), retry: false,
    staleTime: Infinity, gcTime: 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async () => request.kind === 'list'
      ? window.weflowLite.jobs.listChatExportRuns({ accountId, scheduleId: request.scheduleId, limit: 100 })
      : { records: [await window.weflowLite.jobs.getChatExportRun({ accountId, runId: request.runId })], truncated: false }
  })
  const reveal = async (runId: string) => {
    if (revealPending.current) return
    revealPending.current = true; setRevealing(true); setRevealNotice('')
    try {
      await window.weflowLite.jobs.revealChatExportRun({ accountId, runId })
      if (mounted.current) setRevealNotice('已请求系统在文件管理器中定位任务目录；未打开其中的导出文件。')
    } catch (reason) {
      if (mounted.current) setRevealNotice(`定位请求未完成：${reason instanceof Error ? reason.message : '读取出错'}。请确认账号仍可访问、应用已解锁且产物目录仍存在。`)
    } finally { revealPending.current = false; if (mounted.current) setRevealing(false) }
  }
  const listSchedule = () => setRequest(current => ({ kind: 'list', scheduleId: schedule.trim(), revision: current.revision + 1 }))
  const getRun = (runId: string) => { setRun(runId); setRequest(current => ({ kind: 'get', runId, revision: current.revision + 1 })) }
  return { query, schedule, setSchedule, run, setRun, request, revealing, revealNotice, reveal, listSchedule, getRun }
}

export type ChatExportRuns = ReturnType<typeof useChatExportRuns>
