import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { validateChatExportSchedulePlan, type ChatExportSchedulePlan } from '../../../../../shared/chat-export-schedule'
import { scheduleRunOutcomeNotice } from '../export-center-model'
import { confirmAction } from '../../../components/ui/confirm/confirm-store'
import { exportPreferences } from '../export-preferences'
import { newExportCenterPlan, schedulePlanProblems } from '../components/schedules/schedule-plan-model'

/**
 * Chat export schedules of one account. Every write uses the plan's
 * updatedAt as a compare-and-swap token; a write without a reply turns
 * "uncertain" and only a read-back by the same plan id can clear it.
 */
export function useChatExportSchedules({ accountId, conversations }: { accountId: string; conversations: readonly { id: string; name: string }[] }) {
  const [draft, setDraft] = useState<ChatExportSchedulePlan | null>(null)
  const [existing, setExisting] = useState(false), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [lookup, setLookup] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [readBackAbsent, setReadBackAbsent] = useState(false)
  const pending = useRef(false), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const query = useQuery({ queryKey: ['chat-export-schedules', accountId],
    queryFn: () => window.weflowLite.jobs.listChatExportSchedules({ accountId, includeDisabled: true, limit: 100 }),
    enabled: Boolean(accountId), retry: false, staleTime: 30_000, refetchOnWindowFocus: false, refetchOnReconnect: false })
  const update = (patch: Partial<ChatExportSchedulePlan>) => setDraft(value => value && ({ ...value, ...patch }))
  /** Applies one of the plan model's rules to the draft. */
  const change = (next: (plan: ChatExportSchedulePlan) => ChatExportSchedulePlan) => setDraft(value => value && next(value))
  const newPlan = () => {
    if (pending.current || uncertain) return
    setDraft(newExportCenterPlan(accountId, conversations[0] ? [conversations[0].id] : [], exportPreferences(), Date.now()))
    setExisting(false); setError(''); setNotice('新计划默认暂停；保存并启用后才按周期执行。')
  }
  const load = async (scheduleId: string) => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(''); setReadBackAbsent(false)
    try {
      const plan = await window.weflowLite.jobs.getChatExportSchedule({ accountId, scheduleId })
      if (!mounted.current) return
      setDraft(plan); setExisting(true); setUncertain(false); setLookup(scheduleId)
      setNotice('已读取当前保存的计划；请核对配置后再操作。')
    } catch (reason) {
      if (!mounted.current) return
      const code = reason instanceof Error ? reason.message : String(reason)
      setError(code)
      setReadBackAbsent(code.includes('CHAT_EXPORT_SCHEDULE_NOT_FOUND'))
      // An unknown write is not retried merely because a later read failed.
      setNotice('读回失败不会自动重发修改；保留原计划 ID。可继续读回或刷新列表确认。')
    } finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  const mutate = async (kind: 'save' | 'run' | 'delete') => {
    if (!draft || pending.current || uncertain) return
    let plan: ChatExportSchedulePlan
    const problems = kind === 'save' ? schedulePlanProblems(draft) : []
    if (problems.length) { setError(problems.join(' ')); return }
    try { plan = kind === 'save' ? validateChatExportSchedulePlan(draft) : draft }
    catch { setError('请检查会话、导出格式、执行间隔、聊天时间范围和首次执行时间。'); return }
    if (kind === 'delete') {
      const confirmed = await confirmAction({ title: '删除导出计划', message: '删除这个未来导出计划？已经领取或正在执行的导出不会取消。', confirmLabel: '删除', tone: 'danger' })
      if (!confirmed || pending.current || !mounted.current) return
    }
    pending.current = true; setBusy(true); setError(''); setNotice(''); setReadBackAbsent(false)
    try {
      if (kind === 'save') {
        const saved = await window.weflowLite.jobs.saveChatExportSchedule({ plan, mode: existing ? 'replace' : 'create', expectedUpdatedAtUnixMs: existing ? plan.updatedAtUnixMs : '0' })
        if (!mounted.current) return
        setDraft(saved); setExisting(true); setNotice(saved.enabled ? '计划已保存并启用；尚未代表导出完成。' : '计划已保存，当前暂停。')
      } else {
        const request = { accountId, scheduleId: plan.scheduleId, expectedUpdatedAtUnixMs: plan.updatedAtUnixMs }
        if (kind === 'delete') {
          await window.weflowLite.jobs.deleteChatExportSchedule(request)
          if (!mounted.current) return
          setDraft(null); setExisting(false); setNotice('未来计划已删除；已领取导出不受影响。')
        } else {
          const result = await window.weflowLite.jobs.runChatExportScheduleNow(request)
          if (!mounted.current) return
          setDraft(result.plan); setNotice(scheduleRunOutcomeNotice(result.outcome))
        }
      }
      void query.refetch()
    } catch (reason) {
      if (!mounted.current) return
      setUncertain(true); setLookup(plan.scheduleId)
      setError(reason instanceof Error ? reason.message : String(reason))
      setNotice('操作结果待确认。请按原计划 ID 读回，不自动重发，请先核对这条计划后再操作。')
    } finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  const resolveAbsent = () => {
    setUncertain(false); setReadBackAbsent(false); setError('')
    if (existing) { setDraft(null); setExisting(false); setNotice('最新读回未找到旧计划，已结束本地待确认状态。未取消任何已领取导出。') }
    else setNotice('最新查询没有找到这条新计划。已保留原编号与设置，可核对后再次保存。')
  }
  return { query, draft, existing, busy, error, notice, lookup, setLookup, uncertain, readBackAbsent, update, change, newPlan, load, mutate, resolveAbsent }
}

export type ChatExportSchedulesState = ReturnType<typeof useChatExportSchedules>
