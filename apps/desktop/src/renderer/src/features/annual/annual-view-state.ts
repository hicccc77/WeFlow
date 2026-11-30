import { queryOptions } from '@tanstack/react-query'
import type { ReportPeriod } from './report-period.ts'

/**
 * Where the 年度报告 page is: WeFlow's home with two cards, a report, or the friend picker.
 * A report covers the window over the view that opened it; a 双人报告 keeps its friend list's
 * year (`pickerPeriod`) apart from its own, so changing the report's year leaves the list as it was.
 */
export type AnnualView =
  | { kind: 'home' }
  | { kind: 'annual'; period: ReportPeriod }
  | { kind: 'picker'; period: ReportPeriod }
  | { kind: 'dual'; period: ReportPeriod; conversationId: string; displayName: string; pickerPeriod: ReportPeriod }

/** The view plus each card's own year choice (null until the user picks one). */
export type AnnualViewState = { view: AnnualView; annualPeriod: ReportPeriod | null; dualPeriod: ReportPeriod | null }

export const DEFAULT_ANNUAL_VIEW: AnnualViewState = { view: { kind: 'home' }, annualPeriod: null, dualPeriod: null }

/**
 * Remember the page for this account while the app is open, across page
 * unmounts, like 聊天分析's view. Never fetched: only the page writes it.
 */
export function annualViewStateOptions(accountId: string) {
  return queryOptions({
    queryKey: ['annual-view-state', accountId] as const,
    queryFn: () => DEFAULT_ANNUAL_VIEW,
    initialData: DEFAULT_ANNUAL_VIEW,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity
  })
}

/** 关闭 / 返回: a 双人报告 goes back to its friend list as it was, the list and the 年度报告 to the home cards. */
export function backView(view: AnnualView): AnnualView {
  return view.kind === 'dual' ? { kind: 'picker', period: view.pickerPeriod } : { kind: 'home' }
}

/** The friend list opens one friend's report for the list's year. */
export function dualView(view: AnnualView, conversationId: string, displayName: string): AnnualView {
  return view.kind === 'picker' ? { kind: 'dual', period: view.period, pickerPeriod: view.period, conversationId, displayName } : view
}

/** The year switcher inside a report or the picker changes only that view's period. */
export function withPeriod(view: AnnualView, period: ReportPeriod): AnnualView {
  return view.kind === 'home' ? view : { ...view, period }
}
