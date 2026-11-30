/** Isolated account context for the real record/media components; no account IPC. */
export const useWorkspaceScope = () => ({ activeAccountId: 'fixture-account', accountEpoch: 0, hasRemoteAccount: false })
export const useWorkspace = useWorkspaceScope
