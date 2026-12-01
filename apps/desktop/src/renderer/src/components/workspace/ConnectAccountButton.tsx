import { useWorkspace } from '../../app/workspace-context'

export function ConnectAccountButton() {
  const { onOpenOnboarding } = useWorkspace()
  return <button type="button" className="settings-primary" disabled={!onOpenOnboarding} onClick={onOpenOnboarding}>连接微信账号</button>
}
