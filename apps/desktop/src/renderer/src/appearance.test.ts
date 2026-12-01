import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { APPEARANCE_STORAGE_KEY, createAppearanceStore, parseAppearanceMode, type AppearanceTheme } from './appearance.ts'

function fixture({ preference = null, dark = false, blocked = false }: { preference?: string | null; dark?: boolean; blocked?: boolean } = {}) {
  let saved = preference
  let listener: ((dark: boolean) => void) | undefined
  const themes: AppearanceTheme[] = []
  const store = createAppearanceStore({
    readPreference() { if (blocked) throw new Error('storage restricted'); return saved },
    writePreference(value) { if (blocked) throw new Error('storage restricted'); saved = value },
    systemIsDark: () => dark,
    applyTheme: theme => { themes.push(theme) },
    listenToSystemTheme(next) { listener = next; return () => { listener = undefined } }
  })
  return { store, themes, saved: () => saved, changeSystem: (next: boolean) => listener?.(next) }
}

describe('appearance preference and system theme', () => {
  it('uses one versioned local storage key and defaults invalid preferences to system', () => {
    assert.equal(APPEARANCE_STORAGE_KEY, 'weflow-lite.appearance.v1')
    for (const value of [null, '', '{', 'null', '42', '"dark"', '{"mode":"sepia"}', '{}']) {
      assert.equal(parseAppearanceMode(value), 'system')
    }
    for (const mode of ['light', 'dark', 'system']) assert.equal(parseAppearanceMode(JSON.stringify({ mode })), mode)
  })

  it('applies the current system theme on initialization before subscribers mount', () => {
    const { store, themes } = fixture({ dark: true })
    assert.deepEqual(store.getSnapshot(), { mode: 'system', theme: 'dark' })
    assert.deepEqual(themes, ['dark'])
    store.dispose()
  })

  it('restores a manual preference instead of overriding it with the system', () => {
    const { store, themes } = fixture({ preference: '{"mode":"light"}', dark: true })
    assert.deepEqual(store.getSnapshot(), { mode: 'light', theme: 'light' })
    assert.deepEqual(themes, ['light'])
    store.dispose()
  })

  it('tracks system changes and keeps snapshots stable while nothing changes', () => {
    const { store, changeSystem } = fixture()
    let updates = 0
    const unsubscribe = store.subscribe(() => { updates++ })
    const initial = store.getSnapshot()
    changeSystem(false)
    assert.strictEqual(store.getSnapshot(), initial)
    assert.equal(updates, 0)
    changeSystem(true)
    assert.deepEqual(store.getSnapshot(), { mode: 'system', theme: 'dark' })
    assert.equal(updates, 1)
    unsubscribe()
    changeSystem(false)
    assert.equal(updates, 1)
    store.dispose()
  })

  it('persists a manual choice and ignores system changes until system is reselected', () => {
    const { store, saved, changeSystem, themes } = fixture()
    store.setMode('dark')
    assert.equal(saved(), '{"mode":"dark"}')
    const selected = store.getSnapshot()
    changeSystem(true)
    changeSystem(false)
    assert.strictEqual(store.getSnapshot(), selected)
    assert.deepEqual(themes, ['light', 'dark'])
    store.setMode('system')
    assert.equal(saved(), '{"mode":"system"}')
    assert.deepEqual(store.getSnapshot(), { mode: 'system', theme: 'light' })
    store.dispose()
  })

  it('notifies a mode change even when its resolved color stays the same', () => {
    const { store } = fixture()
    let updates = 0
    store.subscribe(() => { updates++ })
    store.setMode('light')
    assert.deepEqual(store.getSnapshot(), { mode: 'light', theme: 'light' })
    assert.equal(updates, 1)
    store.setMode('light')
    assert.equal(updates, 1)
    store.dispose()
  })

  it('continues to switch in memory when storage is restricted', () => {
    const { store } = fixture({ blocked: true, dark: true })
    assert.deepEqual(store.getSnapshot(), { mode: 'system', theme: 'dark' })
    assert.doesNotThrow(() => store.setMode('light'))
    assert.deepEqual(store.getSnapshot(), { mode: 'light', theme: 'light' })
    store.dispose()
  })

  it('releases the system listener and subscribers on disposal', () => {
    const { store, changeSystem } = fixture()
    let updates = 0
    store.subscribe(() => { updates++ })
    const initial = store.getSnapshot()
    store.dispose()
    store.dispose()
    changeSystem(true)
    store.setMode('dark')
    assert.strictEqual(store.getSnapshot(), initial)
    assert.equal(updates, 0)
  })
})
