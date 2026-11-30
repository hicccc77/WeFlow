import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { WeFlowLiteAccount, WeFlowLiteBridge, WeFlowLiteContact } from '../../../src/shared/bridge'
import { AccountMenu } from '../../../src/renderer/src/app/AccountMenu'
import { WorkspaceProvider, useWorkspace, type WorkspaceRuntime, type WorkspaceState } from '../../../src/renderer/src/app/workspace-context'
import { NavigationProvider } from '../../../src/renderer/src/app/use-navigation'
import { ACCOUNT_PROFILE_CACHE_KEY, accountProfileKey, readAccountProfileCache } from '../../../src/renderer/src/account-profile-cache'
import { CONTACT_EXACT_PREFIX, senderContactQueryKey } from '../../../src/renderer/src/chat-avatar'
import '../../../src/renderer/src/app/app-shell.css'
import './style.css'

const { ipcRenderer } = (window as unknown as { require(name: string): { ipcRenderer: { send(channel: string, result: unknown): void } } }).require('electron')
const pause = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))
const check = (condition: unknown, message: string) => { if (!condition) throw Error(message) }
async function until(condition: () => boolean, message: string) {
  const end = Date.now() + 3000
  while (!condition()) { if (Date.now() >= end) throw Error(message); await pause() }
}
function raster(color: string) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32
  const context = canvas.getContext('2d')!; context.fillStyle = color; context.fillRect(0, 0, 32, 32)
  return canvas.toDataURL('image/png')
}
const images = [raster('#b64c4c'), raster('#4777b8'), raster('#50924e')]
const avatarSources = ['https://wx.qlogo.cn/fixture-account-a', 'https://wx.qlogo.cn/fixture-account-b', 'https://wx.qlogo.cn/fixture-account-a-new']
const makeAccount = (id: string, subjectId: string, selected: boolean): WeFlowLiteAccount => ({
  id, subjectId, displayName: subjectId, sourceProfile: 'fixture', dataSourcePath: `fixture/${id}`, schemaProfile: '', state: 'ready',
  handleGeneration: '1', lastErrorCode: '', selected, handleState: selected ? 'open' : 'inactive', activeHandleGeneration: '1', handleErrorCode: '',
  capabilities: [], detected: true, usable: true, enabled: true, verified: true, ready: true
})
let registry = [makeAccount('fixture-account-a', 'fixture_self_a', true), makeAccount('fixture-account-b', 'fixture_self_b', false)]
let offline = false, contactDelay = 0, avatarDelay = 0, replacement = false, broken = false
const contactCalls: { id: string; username: string }[] = []
const bridge = {
  accounts: {
    list: async () => registry.map(row => ({ ...row })),
    select: async (id: string) => {
      await pause(50)
      registry = registry.map(row => ({ ...row, selected: row.id === id, handleState: row.id === id ? 'open' : 'inactive' }))
      return { ...registry.find(row => row.id === id)! }
    },
    readAccountAvatar: async (url: string) => {
      await pause(avatarDelay)
      if (offline) throw Error('fixture offline')
      return broken ? 'data:image/png;base64,AA==' : images[avatarSources.indexOf(url)]
    }
  },
  data: { contacts: async (id: string, query: string): Promise<WeFlowLiteContact[]> => {
    const username = query.slice(CONTACT_EXACT_PREFIX.length)
    contactCalls.push({ id, username })
    const index = id === 'fixture-account-a' ? 0 : 1
    check(username === ['fixture_self_a', 'fixture_self_b'][index], 'Contact read used another account username')
    check(registry.find(row => row.id === id)?.selected, 'Inactive account caused a database read')
    await pause(contactDelay)
    if (offline) throw Error('fixture offline')
    return [{ username, displayName: '', alias: '', remark: '', nickname: index === 0 ? '虚构账号甲' : '虚构账号乙',
      avatarRef: avatarSources[index === 0 && replacement ? 2 : index], localType: 0, flags: '', sourceTable: '', fields: [] }]
  } },
  conversations: { page: async () => ({ items: [], nextCursor: '' }) }
}
window.weflowLite = bridge as unknown as WeFlowLiteBridge
const runtime = { loading: false, applicationLockLoading: false, onRefresh() {} } as WorkspaceRuntime
let state: WorkspaceState, client: QueryClient, mountedGeneration = 0
function Probe({ generation }: { generation: number }) {
  state = useWorkspace()
  React.useLayoutEffect(() => { mountedGeneration = generation }, [generation])
  return <AccountMenu />
}
const root = createRoot(document.getElementById('root')!)
function mount(key: number) {
  client = new QueryClient()
  root.render(<React.StrictMode><QueryClientProvider key={key} client={client}><NavigationProvider>
    <WorkspaceProvider runtime={runtime}><Probe generation={key} /></WorkspaceProvider>
  </NavigationProvider></QueryClientProvider></React.StrictMode>)
}
const trigger = () => document.querySelector<HTMLButtonElement>('.app-account-button')!
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
const imageLoaded = (element: Element | null | undefined, expected: string) => {
  const image = element?.querySelector<HTMLImageElement>('img')
  return Boolean(image?.complete && image.naturalWidth > 0 && image.src === expected)
}
async function openMenu() { if (trigger().getAttribute('aria-expanded') !== 'true') trigger().click(); await until(() => rows().length === registry.length, 'Menu did not open') }
async function switchTo(id: string) { await state.selectAccount(state.accounts.find(account => account.id === id)); await until(() => state.activeAccountId === id && !state.switchingAccount, 'Switch did not finish') }
function assertProfiles() {
  for (let i = 0; i < 2; i++) {
    check(rows()[i]?.querySelector('strong')?.textContent === ['虚构账号甲', '虚构账号乙'][i], 'Inactive nickname disappeared after switching')
    check(rows()[i]?.querySelector('img')?.getAttribute('src') === images[i], 'Inactive avatar disappeared after switching')
  }
}
const passed: string[] = []
async function run() {
  localStorage.removeItem(ACCOUNT_PROFILE_CACHE_KEY)
  mount(1)
  await until(() => state?.activeAccount.name === '虚构账号甲' && imageLoaded(trigger(), images[0]), 'Initial profile did not load')
  passed.push('initial-profile')
  await switchTo('fixture-account-b')
  await until(() => state.activeAccount.name === '虚构账号乙' && imageLoaded(trigger(), images[1]), 'Second profile did not load')
  await openMenu(); await pause(80); assertProfiles()
  passed.push('inactive-name-and-avatar')
  let frameFailure = '', frames = 0, sampling = true
  function sample() {
    if (!sampling) return
    frames++
    try { assertProfiles() } catch (error) { frameFailure ||= String(error) }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
  contactDelay = 160; avatarDelay = 160
  for (const id of ['fixture-account-a', 'fixture-account-b', 'fixture-account-a']) {
    await switchTo(id); await pause(220); assertProfiles()
  }
  sampling = false; check(!frameFailure, `Cached presentation flickered: ${frameFailure}`)
  check(frames > 0, 'No animation frames sampled')
  passed.push('continuous-switch-frames')
  trigger().click(); await pause(250); await openMenu(); assertProfiles()
  passed.push('menu-remount')
  offline = true; client.clear(); mount(2)
  await until(() => mountedGeneration === 2 && state?.activeAccountId === 'fixture-account-a' && imageLoaded(trigger(), images[0]), 'Persistent cache did not restore while offline')
  await openMenu(); assertProfiles(); await pause(250); assertProfiles()
  passed.push('remount-offline-and-refresh-failure')
  offline = false; contactDelay = 0; avatarDelay = 200; replacement = true
  await client.invalidateQueries({ queryKey: senderContactQueryKey(state.activeAccountId, state.accountEpoch, state.selfUsername) })
  check(imageLoaded(trigger(), images[0]), 'Refreshing avatar discarded the cached image')
  await until(() => imageLoaded(trigger(), images[2]), 'New avatar did not replace the cached image')
  await until(() => readAccountProfileCache(localStorage).get(accountProfileKey(registry[0]))?.avatarUri === images[2], 'New avatar was not persisted')
  passed.push('refresh-keeps-old-until-new-decodes')
  broken = true; replacement = false
  await client.invalidateQueries({ queryKey: senderContactQueryKey(state.activeAccountId, state.accountEpoch, state.selfUsername) })
  await pause(300)
  check(imageLoaded(trigger(), images[2]), 'Bad replacement image discarded the last decoded avatar')
  check(readAccountProfileCache(localStorage).get(accountProfileKey(registry[0]))?.avatarUri === images[2], 'Bad bytes poisoned the persistent cache')
  passed.push('decode-failure-retains-last-good-image')
  const removedImage = rows()[1].querySelector('img')!
  const removedKey = accountProfileKey(registry[1])
  registry = registry.slice(0, 1); client.setQueryData(['accounts'], registry)
  await until(() => rows().length === 1 && !readAccountProfileCache(localStorage).has(removedKey), 'Removed account cache was retained')
  removedImage.dispatchEvent(new Event('load')); await pause(40)
  check(!readAccountProfileCache(localStorage).has(removedKey), 'Retired image restored a removed account cache')
  passed.push('remove-and-late-load')
  const oldKey = accountProfileKey(registry[0])
  offline = true; registry = [{ ...registry[0], dataSourcePath: 'fixture/replaced-source' }]; client.setQueryData(['accounts'], registry)
  await until(() => !readAccountProfileCache(localStorage).has(oldKey), 'Replaced source inherited stale presentation')
  check(state.activeAccount.name === registry[0].displayName, 'Replaced source inherited the previous nickname')
  check(!trigger().querySelector('img'), 'Replaced source inherited the previous avatar')
  passed.push('source-replacement')
  offline = false; broken = false; avatarDelay = 150
  localStorage.setItem(ACCOUNT_PROFILE_CACHE_KEY, JSON.stringify([[accountProfileKey(registry[0]), { nickname: '虚构账号甲', avatarUri: 'data:image/png;base64,AA==' }]]))
  client.clear(); mount(3)
  await until(() => mountedGeneration === 3 && state.activeAccountId === 'fixture-account-a' && imageLoaded(trigger(), images[0]), 'A damaged cached placeholder poisoned the valid remote avatar')
  passed.push('damaged-placeholder-recovers')
  // Leave a representative two-account menu in the screenshot, using the actual persisted profiles.
  registry = [...registry, makeAccount('fixture-account-b', 'fixture_self_b', false)]; client.setQueryData(['accounts'], registry)
  await until(() => state.accounts.length === 2, 'Second fixture account did not re-register')
  await switchTo('fixture-account-b')
  await until(() => imageLoaded(trigger(), images[1]), 'Re-registered fixture avatar did not load')
  await openMenu()
  await until(() => imageLoaded(rows()[0], images[0]) && imageLoaded(rows()[1], images[1]), 'Final menu did not decode both cached avatars')
  ipcRenderer.send('account-profiles:result', { ok: true, passed, frames, contactReads: contactCalls.length })
}
run().catch(error => ipcRenderer.send('account-profiles:result', { ok: false, passed, error: String(error.stack ?? error) }))
