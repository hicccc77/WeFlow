import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createNavigationStore, type NavigationStore } from './navigation'

const NavigationContext = createContext<NavigationStore | null>(null)

export function NavigationProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createNavigationStore())
  return <NavigationContext.Provider value={store}>{children}</NavigationContext.Provider>
}

export function useNavigationStore(): NavigationStore {
  const store = useContext(NavigationContext)
  if (!store) throw new Error('NAVIGATION_PROVIDER_MISSING')
  return store
}

export function useNavigation() {
  const store = useNavigationStore()
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return { ...state, navigate: store.navigate, consumeExportRequest: store.consumeExportRequest,
    setExportConversationActivation: store.setExportConversationActivation }
}
