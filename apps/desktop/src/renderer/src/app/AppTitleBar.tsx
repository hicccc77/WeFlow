import { BrandMark } from '../components/ui/brand-mark'
import { TitleBar } from '../components/window/TitleBar'
import './app-window.css'

/**
 * Title bar for standalone pre-workspace screens (setup, lock, update, startup errors);
 * once inside the workspace, Sidebar renders the unified chrome with navigation and account controls.
 */
export function AppTitleBar({ workspace: _workspace }: { workspace?: boolean }) {
  return <TitleBar bridge={window.weflowLite.windowChrome} className="app-titlebar" leading={
    <span className="app-titlebar-brand"><BrandMark className="app-titlebar-mark" />WeFlow-Lite</span>
  } />
}
