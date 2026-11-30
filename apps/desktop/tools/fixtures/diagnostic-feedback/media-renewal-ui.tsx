import React, { useState } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { MessagePayload } from '../../../src/renderer/src/features/chat/components/MessagePayload'
import { DiagnosticFeedbackCenter } from '../../../src/renderer/src/components/DiagnosticFeedbackCenter'
import { fixtureRecord } from './media-renewal-data'
import { FavoriteMedia } from '../../../src/renderer/src/features/favorites/components/FavoriteMedia'
import { FavoriteFileCard } from '../../../src/renderer/src/features/favorites/components/FavoriteFileCard'
import { favoriteMediaByItem } from '../../../src/renderer/src/features/favorites/favorite-feed'
import '../../../src/renderer/src/features/chat/styles/record-window.css'

const state = window as any
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const nativeOpen = window.open.bind(window)
state.renewalAlerts = []
state.renewalPanels = 0
window.open = (...args: Parameters<Window['open']>) => {
  const child = nativeOpen(...args)
  state.renewalChild = child
  if (child) {
    const observe = () => {
      for (const alert of child.document.querySelectorAll('.message-record-controls [role="alert"]')) state.renewalAlerts.push(alert.textContent)
      state.renewalPanels += child.document.querySelectorAll('.diagnostic-feedback-region').length
    }
    const observer = new MutationObserver(observe)
    observer.observe(child.document, { subtree: true, childList: true, characterData: true })
    child.addEventListener('pagehide', () => observer.disconnect(), { once: true })
  }
  return child
}
export function MediaRenewalFixture() {
  const [active, setActive] = useState(true)
  const [favorite, setFavorite] = useState(false)
  state.deactivateRenewal = () => setActive(false)
  state.mountFavoriteRenewal = () => setFavorite(true)
  return <QueryClientProvider client={client}>
    <main style={{ padding: 24 }}>{favorite ? <FavoriteRenewalFixture /> : <MessagePayload message={fixtureRecord()} accountId="fixture-account" active={active} scope="fixture-record" />}</main>
    <DiagnosticFeedbackCenter />
  </QueryClientProvider>
}
function FavoriteRenewalFixture() {
  const page = useQuery({ queryKey: ['favorite-page', 'fixture-account'],
    queryFn: () => window.weflowLite.data.favoritePage('fixture-account', { type: -1, query: '', tagId: '', limit: 50, offset: 0, includeTypeCounts: true }), retry: false })
  const media = favoriteMediaByItem(page.data?.items[0]?.media).get(0)
  return media ? <><FavoriteMedia accountId="fixture-account" media={media} label="虚构收藏图片" near />
    <FavoriteFileCard accountId="fixture-account" block={{ kind: 'file', name: '虚构文件.txt', sizeBytes: 1, extension: 'txt', media }} /></> : <span>正在读取虚构收藏</span>
}
