import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithEsbuild } from 'vite'
import * as host from './components/ui/overlay/overlay-host.ts'

type Tree = { props: Record<string, any> }
const compile = async (file: string) => (await transformWithEsbuild(
  readFileSync(new URL(file, import.meta.url), 'utf8'), file,
  { loader: file.endsWith('tsx') ? 'tsx' : 'ts', format: 'cjs', jsx: 'automatic' }
)).code
const [dismissCode, popoverCode] = await Promise.all([
  compile('./components/ui/overlay/use-dismiss.ts'), compile('./components/ui/overlay/PopoverLayer.tsx')
])

// Each window has its own Node constructor, as with PortalWindow's window.open document.
function windowFixture() {
  const NodeClass = runInNewContext(`(class Node {
    constructor(parent = null) { this.parentNode = parent }
    contains(target) {
      for (let node = target; node; node = node.parentNode) if (node === this) return true
      return false
    }
  })`)
  const listeners = new Map<string, (event: any) => void>()
  const windowListeners = new Map<string, (event: any) => void>()
  const events = (handlers: Map<string, (event: any) => void>) => ({
    addEventListener: (name: string, handler: (event: any) => void) => handlers.set(name, handler),
    removeEventListener: (name: string) => handlers.delete(name)
  })
  const view = { Node: NodeClass, ...events(windowListeners) }
  const doc = { defaultView: view, ...events(listeners) }
  const node = (parent?: any): any => Object.assign(new NodeClass(parent), { ownerDocument: doc })
  const body = node(), anchor = node(body), layer = node(body), day = node(layer), hour = node(layer), minute = node(layer), outside = node(body)
  Object.assign(doc, { body })
  return { NodeClass, doc, view, node, body, anchor, layer, day, hour, minute, outside, listeners, windowListeners }
}

function load<T>(code: string, modules: Record<string, unknown>, main: ReturnType<typeof windowFixture>): T {
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'Node', 'document', 'window', code)((name: string) => {
    assert.ok(Object.hasOwn(modules, name), `unexpected dependency ${name}`)
    return modules[name]
  }, module, module.exports, main.NodeClass, main.doc, main.view)
  return module.exports as T
}

test('calendar pointer and scroll events stay inside overlays in the main window and portal windows', () => {
  const main = windowFixture(), popup = windowFixture()
  assert.equal(popup.day instanceof main.NodeClass, false, 'regression: a popup day is not a main-window Node')
  for (const current of [main, popup]) {
    const cleanup: Array<() => void> = []
    const react = {
      useRef: (value: unknown) => ({ current: value }),
      useLayoutEffect: (fn: () => void) => fn(),
      useEffect: (fn: () => () => void) => cleanup.push(fn())
    }
    const { useDismiss } = load<{ useDismiss: (active: boolean, handlers: Record<string, any>) => void }>(dismissCode, { react, './overlay-host': host }, main)
    const received: string[] = []
    useDismiss(true, {
      inside: [{ current: current.anchor }, { current: current.layer }],
      onOutsidePress: () => received.push('outside'), onScroll: () => received.push('scroll'),
      onEscape: () => received.push('escape'), onResize: () => received.push('resize'), onWindowBlur: () => received.push('blur')
    })
    for (const target of [current.anchor, current.day, current.hour]) current.listeners.get('pointerdown')!({ target })
    current.listeners.get('scroll')!({ target: current.layer })
    assert.deepEqual(received, [], 'a day click must survive pointerdown so its click can select the date')
    current.listeners.get('pointerdown')!({ target: current.outside })
    current.listeners.get('scroll')!({ target: current.doc })
    current.listeners.get('scroll')!({ target: current.view })
    current.listeners.get('keydown')!({ key: 'Enter' })
    current.listeners.get('keydown')!({ key: 'Escape' })
    current.windowListeners.get('resize')!({})
    current.windowListeners.get('blur')!({})
    assert.deepEqual(received, ['outside', 'scroll', 'scroll', 'escape', 'resize', 'blur'])
    for (const dispose of cleanup) dispose()
    assert.equal(current.listeners.size + current.windowListeners.size, 0)
  }
})

test('moving between calendar and time digits in a portal keeps the picker open; leaving it dismisses', () => {
  const main = windowFixture()
  for (const current of [main, windowFixture()]) {
    let refIndex = 0, stateIndex = 0
    const reasons: string[] = []
    const jsx = (_type: unknown, props: Tree['props']) => ({ props })
    const { PopoverLayer } = load<{ PopoverLayer: (props: Record<string, any>) => Tree }>(popoverCode, {
      react: {
        useCallback: (fn: unknown) => fn, useLayoutEffect: () => {},
        useRef: (value: unknown) => ({ current: refIndex++ === 0 ? current.layer : value }),
        useState: () => [stateIndex++ === 0 ? current.body : null, () => {}]
      },
      'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-dom': { createPortal: (tree: Tree) => tree },
      '@/lib/utils': { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }, './overlay-host': host,
      './position': {}, './suppress': { useOverlaySuppressed: () => false }, './use-dismiss': { useDismiss: () => {} },
      'motion/react': { usePresence: () => [true, undefined] },
      './use-presence': { usePresence: () => 'open' }, './overlay.css': {}, './popover.css': {}
    }, main)
    const tree = PopoverLayer({ open: true, anchor: { current: current.anchor }, label: '开始时间', onDismiss: (reason: string) => reasons.push(reason) })
    for (const relatedTarget of [current.day, current.hour, current.minute, current.anchor, null]) tree.props.onBlur({ relatedTarget })
    assert.deepEqual(reasons, [], 'time editing and returning focus to the trigger stay inside the picker')
    tree.props.onBlur({ relatedTarget: current.outside })
    assert.deepEqual(reasons, ['focus-out'])
  }
})
