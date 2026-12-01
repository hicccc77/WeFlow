import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { overlayHost, ownerWindow } from '../overlay/overlay-host'
import { outsideViewport, placeMenu, toRect, type MenuPlacement } from '../overlay/position'
import { useOverlaySuppressed } from '../overlay/suppress'
import { useDismiss } from '../overlay/use-dismiss'
import { usePresence } from '../overlay/use-presence'
import {
  firstEnabled, lastEnabled, openIndex, selectKeyAction, stepEnabled, typeAhead, TYPEAHEAD_RESET_MS,
  type SelectProps, type SelectValue
} from './select-model'
import '../overlay/overlay.css'
import './select.css'

export type { SelectOption, SelectProps, SelectValue } from './select-model'

type Placed = { menu: MenuPlacement; listMax: number }

const samePlaced = (a: Placed | null, b: Placed) => a !== null && a.listMax === b.listMax
  && (Object.keys(b.menu) as (keyof MenuPlacement)[]).every(key => a.menu[key] === b.menu[key])

/**
 * Select-only combobox. DOM focus never leaves the trigger: the menu is portalled, its
 * mousedown is cancelled, and the active option is announced through aria-activedescendant.
 */
export function Select<T extends SelectValue>({
  value, options, onChange, label, placeholder = '请选择', size = 'md', variant = 'field', pressed,
  placement = 'bottom-start', minMenuWidth = 160, disabled = false, tabIndex, renderValue, className, id, fullWidth = false
}: SelectProps<T>) {
  const autoId = useId()
  const baseId = id ?? autoId
  const labelId = `${baseId}-label`, listboxId = `${baseId}-listbox`
  const optionId = (index: number) => `${baseId}-opt-${index}`
  const suppressed = useOverlaySuppressed()
  const inert = disabled || suppressed
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [placed, setPlaced] = useState<Placed | null>(null)
  if (inert && open) setOpen(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  /** Unconstrained menu width and the menu's own padding + border, from the measuring pass. */
  const natural = useRef<{ width: number; chrome: number } | null>(null)
  const buffer = useRef('')
  const bufferTimer = useRef<number | undefined>(undefined)
  const reveal = useRef<'center' | 'nearest' | null>(null)
  const frame = useRef(0)
  const presence = usePresence(open, menuRef)

  const selectedIndex = options.findIndex(option => option.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined
  const activeIndex = active !== null && active < options.length ? active : null
  const isPressed = pressed ?? (variant === 'segment' ? selected !== undefined : false)

  const close = () => {
    setOpen(false)
    buffer.current = ''
    window.clearTimeout(bufferTimer.current)
  }
  const openMenu = (index: number | null) => {
    if (inert || options.length === 0) return
    setHost(overlayHost(triggerRef.current))
    setActive(index)
    reveal.current = 'center'
    setOpen(true)
  }
  const moveTo = (index: number | null) => {
    if (index === null) return
    setActive(index)
    reveal.current = 'nearest'
  }
  const commit = (index: number | null) => {
    const option = index === null ? undefined : options[index]
    close()
    if (option && !option.disabled && option.value !== value) onChange(option.value)
  }
  const type = (char: string, from: number) => {
    buffer.current += char
    window.clearTimeout(bufferTimer.current)
    bufferTimer.current = window.setTimeout(() => { buffer.current = '' }, TYPEAHEAD_RESET_MS)
    return typeAhead(options, buffer.current, from)
  }

  const position = () => {
    const trigger = triggerRef.current, list = listRef.current, size = natural.current
    if (!trigger || !list || !size) return
    const rect = toRect(trigger.getBoundingClientRect())
    const view = ownerWindow(trigger), viewport = { width: view.innerWidth, height: view.innerHeight }
    if (outsideViewport(rect, viewport)) { close(); return }
    const menu = placeMenu(rect, { width: size.width, height: list.scrollHeight + size.chrome }, viewport, { placement, minWidth: minMenuWidth })
    const next = { menu, listMax: Math.max(0, menu.maxHeight - size.chrome) }
    setPlaced(current => samePlaced(current, next) ? current : next)
  }
  const latestPosition = useRef(position)
  useLayoutEffect(() => { latestPosition.current = position })
  const schedule = () => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => latestPosition.current())
  }

  // Measuring pass: no width or position yet, so the menu shows its natural size.
  useLayoutEffect(() => {
    if (presence !== 'measuring') return
    const menu = menuRef.current, list = listRef.current
    if (!menu || !list) return
    natural.current = { width: menu.offsetWidth, chrome: menu.offsetHeight - list.clientHeight }
    latestPosition.current()
  }, [presence])
  // Bring the active option into view: centred on open, nearest after keyboard moves.
  useLayoutEffect(() => {
    if (presence !== 'open' || !reveal.current) return
    const list = listRef.current
    const option = activeIndex === null ? null : list?.children[activeIndex] ?? null
    if (list && option) {
      if (reveal.current === 'center') {
        const listRect = list.getBoundingClientRect(), optionRect = option.getBoundingClientRect()
        list.scrollTop += optionRect.top - listRect.top - (list.clientHeight - optionRect.height) / 2
      } else option.scrollIntoView({ block: 'nearest' })
    }
    reveal.current = null
  })
  useEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    if (!trigger) return
    const observer = new ResizeObserver(schedule)
    observer.observe(trigger)
    return () => { observer.disconnect(); cancelAnimationFrame(frame.current) }
  }, [open]) // schedule only reads refs
  useEffect(() => () => window.clearTimeout(bufferTimer.current), [])

  useDismiss(open, {
    inside: [triggerRef, menuRef],
    onOutsidePress: close,
    onScroll: schedule,
    onResize: schedule,
    onWindowBlur: close
  })

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (inert) return
    const action = selectKeyAction({
      key: event.key, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
      isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode
    }, open, buffer.current.length > 0)
    switch (action.type) {
      case 'none':
        // An open menu keeps ←/→ from reaching a surrounding roving group, which would move focus away.
        if (open && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) event.preventDefault()
        return
      case 'tab': close(); return
      case 'cancel': event.preventDefault(); event.stopPropagation(); close(); return
    }
    event.preventDefault()
    switch (action.type) {
      case 'open': openMenu(openIndex(options, selectedIndex, action.target)); break
      case 'open-type': {
        const match = type(action.char, selectedIndex)
        openMenu(match ?? openIndex(options, selectedIndex, 'selected-or-first'))
        break
      }
      case 'move': moveTo(stepEnabled(options, activeIndex ?? (action.by > 0 ? -1 : options.length), action.by)); break
      case 'edge': moveTo(action.to === 'first' ? firstEnabled(options) : lastEnabled(options)); break
      case 'type': moveTo(type(action.char, activeIndex ?? -1)); break
      case 'commit': commit(activeIndex); break
    }
  }

  const menuStyle = (presence === 'measuring' || !placed ? { left: 0, top: 0 } : {
    left: placed.menu.left, top: placed.menu.top, width: placed.menu.width,
    '--ui-menu-max-height': `${placed.listMax}px`,
    '--ui-origin-x': `${placed.menu.originX}px`,
    '--ui-origin-y': placed.menu.side === 'top' ? '100%' : '0%'
  }) as CSSProperties

  return <span className="ui-select-root" data-full={fullWidth ? 'true' : undefined}>
    <span id={labelId} className="ui-visually-hidden">{label}</span>
    <button ref={triggerRef} type="button" id={`${baseId}-trigger`} className={cn('ui-select', className)} role="combobox"
      aria-labelledby={labelId} aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? listboxId : undefined}
      aria-activedescendant={open && activeIndex !== null ? optionId(activeIndex) : undefined}
      data-size={size} data-variant={variant} data-pressed={isPressed ? 'true' : undefined}
      disabled={inert} tabIndex={tabIndex}
      onClick={() => { if (open) close(); else openMenu(openIndex(options, selectedIndex, 'selected-or-first')) }}
      onKeyDown={onKeyDown}
      onKeyUp={event => { if (event.key === ' ') event.preventDefault() }}
      onBlur={() => { if (open) close() }}>
      <span className="ui-select-value" data-placeholder={selected ? undefined : 'true'}>
        {renderValue?.(selected) ?? selected?.label ?? placeholder}
      </span>
      <ChevronDown className="ui-select-chevron" size={14} aria-hidden="true" />
    </button>
    {presence !== 'unmounted' && host && createPortal(
      <div ref={menuRef} className="ui-select-menu" data-state={presence} data-side={placed?.menu.side ?? 'bottom'} style={menuStyle}
        onMouseDown={event => event.preventDefault()}>
        <ul ref={listRef} role="listbox" id={listboxId} className="ui-select-list" aria-labelledby={labelId}>
          {options.map((option, index) => <li key={`${typeof option.value}:${option.value}`} role="option" id={optionId(index)}
            className="ui-select-option" aria-selected={index === selectedIndex} aria-disabled={option.disabled ? true : undefined}
            data-active={index === activeIndex ? 'true' : undefined} data-divider-after={option.dividerAfter ? 'true' : undefined}
            data-leading={option.leading ? 'true' : undefined}
            onPointerMove={() => { if (!option.disabled && activeIndex !== index) setActive(index) }}
            onClick={() => { if (!option.disabled) commit(index) }}>
            {option.leading && <span className="ui-select-option-leading" aria-hidden="true">{option.leading}</span>}
            <span className="ui-select-option-text">
              <span className="ui-select-option-label">{option.label}</span>
              {option.description && <span className="ui-select-option-description">{option.description}</span>}
            </span>
            <span className="ui-select-option-meta">{option.meta}</span>
            <Check className="ui-select-check" size={14} aria-hidden="true" />
          </li>)}
        </ul>
      </div>, host)}
  </span>
}
