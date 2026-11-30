import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useConversations } from '../features/chat/hooks/use-conversations'
import { useAccountSelection } from './use-account-selection'

/** App-owned runtime handed to the workspace once the gates are passed. */
export type WorkspaceRuntime = {
  onOpenOnboarding?(): void
}

function useWorkspaceState(runtime: WorkspaceRuntime) {
  const account = useAccountSelection()
  const conversations = useConversations({
    activeAccountId: account.activeAccountId, hasRemoteAccount: account.hasRemoteAccount
  })
  return {
    ...runtime, ...account, ...conversations
  }
}

export type WorkspaceState = ReturnType<typeof useWorkspaceState>

const WorkspaceContext = createContext<WorkspaceState | null>(null)

/** The account a view reads from. Unlike the whole workspace, it changes only on an account switch. */
export type WorkspaceScope = { activeAccountId: string; accountEpoch: number; hasRemoteAccount: boolean }
const WorkspaceScopeContext = createContext<WorkspaceScope | null>(null)

export function WorkspaceProvider({ runtime, children }: { runtime: WorkspaceRuntime; children: ReactNode }) {
  const value = useWorkspaceState(runtime)
  const { activeAccountId, accountEpoch, hasRemoteAccount } = value
  const scope = useMemo(() => ({ activeAccountId, accountEpoch, hasRemoteAccount }), [activeAccountId, accountEpoch, hasRemoteAccount])
  return <WorkspaceContext.Provider value={value}><WorkspaceScopeContext.Provider value={scope}>{children}</WorkspaceScopeContext.Provider></WorkspaceContext.Provider>
}

/**
 * The account scope alone. The workspace value is new on every app render (status polls,
 * lock checks), so per-row components such as avatars and messages read this instead.
 */
export function useWorkspaceScope(): WorkspaceScope {
  const value = useContext(WorkspaceScopeContext)
  if (!value) throw new Error('WORKSPACE_PROVIDER_MISSING')
  return value
}

/** Active account, account switching and conversation pages. */
export function useWorkspace(): WorkspaceState {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error('WORKSPACE_PROVIDER_MISSING')
  return value
}
