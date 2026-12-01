import { useQuery } from '@tanstack/react-query'

const EMPTY: readonly string[] = []

/** Reads the existing exclusion list for report generation. */
export function useAnalyticsPreferences({ accountId, accountEpoch }: { accountId: string; accountEpoch: number }) {
  const api = window.weflowLite.analysis?.preferences
  const supported = typeof api?.get === 'function'
  const queryKey = ['analytics-preferences', accountId, accountEpoch] as const
  const query = useQuery({
    queryKey,
    queryFn: () => {
      const preferences = window.weflowLite.analysis?.preferences
      if (!preferences) throw new Error('ANALYTICS_PREFERENCES_UNSUPPORTED')
      return preferences.get(accountId)
    },
    enabled: supported && Boolean(accountId),
    retry: false,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  return { supported, query, excludedIds: query.data?.excludedConversationIds ?? EMPTY }
}
