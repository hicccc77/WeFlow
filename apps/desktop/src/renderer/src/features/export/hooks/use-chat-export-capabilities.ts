import { useQuery } from '@tanstack/react-query'
import type { ChatExportCapabilities } from '../../../../../shared/chat-export-v2'

/**
 * What the v2 export engine supports, or null while the Engine has none. Message type
 * filters, attachment kinds and transcripts only show when it can honour them.
 */
export function useChatExportCapabilityState() {
  const enabled = Boolean(window.weflowLite.chatExport)
  const query = useQuery({
    queryKey: ['chat-export-capabilities'],
    queryFn: async () => await window.weflowLite.chatExport?.capabilities() ?? null,
    enabled,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false
  })
  return {
    capabilities: query.data ?? null,
    loading: enabled && query.isPending,
    failed: enabled && query.isError,
    retry: () => { void query.refetch() }
  }
}

export function useChatExportCapabilities(): ChatExportCapabilities | null {
  return useChatExportCapabilityState().capabilities
}
