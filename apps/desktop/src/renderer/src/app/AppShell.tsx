import { memo, useDeferredValue } from 'react'
import { KEEP_ALIVE_PAGES, NAVIGATION_ITEMS, pageMounted, type PageId } from './navigation'
import { NavigationProvider, useNavigation } from './use-navigation'
import { WorkspaceProvider, useWorkspace, type WorkspaceRuntime } from './workspace-context'
import { UiMotionScope } from '../components/ui/motion'
import { Sidebar } from './Sidebar'
import { AccountNotices } from './AccountNotices'
import { PAGE_VIEWS } from './pages'
import { ExportDialogHost } from '../features/export/components/dialog/ExportDialogHost'
import './app-shell.css'

export function AppShell(runtime: WorkspaceRuntime) {
  return <NavigationProvider>
    <WorkspaceProvider runtime={runtime}>
      <WorkspaceMotion><ShellLayout /></WorkspaceMotion>
    </WorkspaceProvider>
  </NavigationProvider>
}

function WorkspaceMotion({ children }: { children: import('react').ReactNode }) {
  const { activeAccountId, accountEpoch } = useWorkspace()
  return <UiMotionScope value={`${activeAccountId}:${accountEpoch}`}>{children}</UiMotionScope>
}

function ShellLayout() {
  const navigation = useNavigation()
  const settledPage = useDeferredValue(navigation.page)
  const settledVisited = useDeferredValue(navigation.visited)
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <AccountNotices />
        {NAVIGATION_ITEMS.map(({ id }) => {
          if (!pageMounted(navigation, id)) return null
          const shown = navigation.page === id
          // A kept-alive page that is already mounted (the chat page above all) re-renders its
          // whole tree when it is left or shown again. Its frame hides or shows at once and its
          // `active` follows in a background render, so that render never delays the switch.
          const settled = KEEP_ALIVE_PAGES.includes(id) && pageMounted({ page: settledPage, visited: settledVisited }, id)
          return <PageFrame key={id} id={id} shown={shown} active={settled ? settledPage === id : shown} />
        })}
      </div>
      {/* The single-page export over any page, and the export tasks of the active account. */}
      <ExportDialogHost />
    </div>
  )
}

/** The frame fades each page in as it is shown, a kept-alive page included. A page whose props did not change skips the render. */
const PageFrame = memo(function PageFrame({ id, shown, active }: { id: PageId; shown: boolean; active: boolean }) {
  const Page = PAGE_VIEWS[id]
  return <div className="app-page" data-page={id} hidden={!shown}><Page active={active} /></div>
})
