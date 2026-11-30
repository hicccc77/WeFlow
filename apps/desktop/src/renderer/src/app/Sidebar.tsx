import type { ReactNode } from 'react'
import { CalendarHeart, Download, Cable } from 'lucide-react'
import { BrandMark } from '../components/ui/brand-mark'
import { TitleBar } from '../components/window/TitleBar'
import { NAVIGATION_ITEMS, type PageId } from './navigation'
import { useNavigation } from './use-navigation'
import { useWorkspace } from './workspace-context'
import { startConversationListActivation } from '../features/export/hooks/conversation-presentation'
import { AccountMenu } from './AccountMenu'

const NAVIGATION_ICONS: Record<PageId, ReactNode> = {
  integration: <Cable size={15} />,
  annual: <CalendarHeart size={15} />,
  export: <Download size={15} />
}

/**
 * Chrome-integrated top navigation shell: brand mark on the left, floating pill switcher
 * for the three workspace destinations in the center, and account switcher + window controls on the right.
 */
export function Sidebar({ collapsed: _collapsed = false }: { collapsed?: boolean }) {
  const { page, navigate } = useNavigation()
  const { conversationPresentationPage } = useWorkspace()
  const select = (next: PageId) => {
    const activation = page !== 'export' && next === 'export'
      ? startConversationListActivation(conversationPresentationPage?.presentationTicket, window.weflowLite.system.beginConversationPresentation)
      : undefined
    navigate(next, { exportConversationActivation: activation })
  }
  return (
    <TitleBar
      bridge={window.weflowLite.windowChrome}
      className="app-titlebar app-topbar"
      leading={<span className="app-titlebar-brand"><BrandMark className="app-titlebar-mark" />WeFlow-Lite</span>}
    >
      <nav id="app-sidebar" className="app-topbar-nav" aria-label="主要功能">
        {NAVIGATION_ITEMS.map(item =>
          <SidebarButton key={item.id} icon={NAVIGATION_ICONS[item.id]} label={item.label} active={page === item.id} onSelect={() => select(item.id)} />)}
      </nav>
      <div className="app-topbar-right">
        <AccountMenu />
      </div>
    </TitleBar>
  )
}

function SidebarButton({ icon, label, active = false, disabled, onSelect, badge }: {
  icon: ReactNode; label: string; active?: boolean; disabled?: boolean; onSelect(): void; badge?: ReactNode
}) {
  return <button type="button" className="app-nav-item" aria-current={active ? 'page' : undefined} aria-label={label} disabled={disabled} onClick={onSelect}>
    {icon}
    <span className="app-nav-label">{label}</span>
    {badge}
  </button>
}
