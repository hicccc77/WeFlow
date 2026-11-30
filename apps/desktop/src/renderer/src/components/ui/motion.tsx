import { createContext, forwardRef, useContext, useLayoutEffect, useRef, useCallback, type HTMLAttributes, type ReactNode, type ComponentType, type RefAttributes } from 'react'
import { AnimatePresence, motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import './motion.css'

/** Retain only the visual exit; callers still settle/cancel their operation immediately. */
const MotionScope = createContext<string>('')
export function UiMotionScope({ value, children }: { value: string; children: ReactNode }) {
  return <MotionScope.Provider value={value}>{children}</MotionScope.Provider>
}
export function Presence({ children, onExitComplete }: { children: ReactNode; onExitComplete?(): void }) {
  const scope = useContext(MotionScope)
  return <AnimatePresence key={scope} initial={false} onExitComplete={onExitComplete}>{children}</AnimatePresence>
}

/** Lazy disclosures: no child is mounted until opened. Exit content becomes inert at once. */
export function Reveal({ open, children, className, id }: {
  open: boolean; children: ReactNode; className?: string; id?: string
}) {
  return <Presence>{open && <RevealBody key="body" className={className} id={id}>{children}</RevealBody>}</Presence>
}

function RevealBody({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  const reduced = useReducedMotion(), present = useIsPresent()
  return <motion.div className="ui-reveal" data-ui-animated initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
    exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : .2, ease: [.22, 1, .36, 1] }}
    inert={!present} aria-hidden={!present || undefined}>
    <div id={id} className={className}>{children}</div>
  </motion.div>
}

/** Native top-layer dialogs also animate out while their parent Presence retains them. */
export const MotionDialog = forwardRef<HTMLDialogElement, HTMLMotionProps<'dialog'> & { managed?: boolean }>(function MotionDialog({ managed, ...props }, ref) {
  const reduced = useReducedMotion(), present = useIsPresent()
  const node = useRef<HTMLDialogElement>(null)
  const assign = useCallback((element: HTMLDialogElement | null) => {
    node.current = element
    if (typeof ref === 'function') ref(element)
    else if (ref) ref.current = element
  }, [ref])
  useLayoutEffect(() => {
    if (!managed) return
    const element = node.current
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [managed])
  return <motion.dialog {...props} ref={assign} data-ui-animated inert={!present || props.inert} data-ui-exiting={!present || undefined}
    initial={{ opacity: 0, y: 6, scale: .99 }} animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={{ opacity: 0, y: 4, scale: .99 }} transition={{ duration: reduced ? 0 : .18, ease: [.22, 1, .36, 1] }} />
})

/** Keyed, non-virtual lists: preserve React identity and let siblings move into the freed space. */
export const MotionRow = forwardRef<HTMLDivElement, HTMLMotionProps<'div'>>(function MotionRow(props, ref) {
  const reduced = useReducedMotion(), present = useIsPresent()
  return <motion.div {...props} ref={ref} data-ui-animated layout="position" inert={!present || props.inert} aria-hidden={!present || undefined}
    initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0, minHeight: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, overflow: 'clip' }}
    transition={{ duration: reduced ? 0 : .2, ease: [.22, 1, .36, 1] }} />
})

/** Animate a keyed view replacement without retaining the previous account's content. */
export function MotionView({ children, ...props }: HTMLAttributes<HTMLDivElement>) {
  const reduced = useReducedMotion()
  return <motion.div {...props as HTMLMotionProps<'div'>} data-ui-animated initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: reduced ? 0 : .2, ease: [.22, 1, .36, 1] }}>{children}</motion.div>
}

function animatedBlock<T extends 'div' | 'p' | 'section' | 'ul' | 'li' | 'span' | 'button' | 'form' | 'article'>(tag: T, listItem = false) {
  const Element = motion[tag] as ComponentType<HTMLMotionProps<T> & RefAttributes<HTMLElement>>
  return forwardRef<HTMLElement, HTMLMotionProps<T>>(function AnimatedBlock(props, ref) {
    const reduced = useReducedMotion(), present = useIsPresent()
    const attributes = props as HTMLMotionProps<T> & HTMLAttributes<HTMLElement>
    const collapse = /(?:export-dialog-more-body|export-content-types|export-dialog-range|export-dialog-subfield|contact-members-panel|agent-model-config-advanced|pm-step-body|agent-wb-form|st-form)/.test(attributes.className ?? '')
    return <Element {...props as HTMLMotionProps<T>} ref={ref} data-ui-animated layout={listItem ? 'position' : undefined}
      inert={!present || attributes.inert} aria-hidden={!present || attributes['aria-hidden']}
      initial={{ opacity: 0, y: 4, ...(collapse ? { height: 0 } : {}) }} animate={{ opacity: 1, y: 0, ...(collapse ? { height: 'auto' } : {}) }}
      exit={{ opacity: 0, y: -3, ...(collapse || listItem ? { height: 0, minHeight: 0, marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0, overflow: 'clip' } : {}) }} transition={{ duration: reduced ? 0 : .18, ease: [.22, 1, .36, 1] }} />
  })
}
export const MotionBlock = animatedBlock('div')
export const MotionParagraph = animatedBlock('p')
export const MotionSection = animatedBlock('section')
export const MotionList = animatedBlock('ul')
export const MotionLi = animatedBlock('li', true)
export const MotionSpan = animatedBlock('span', true)
export const MotionAction = animatedBlock('button', true)
export const MotionForm = animatedBlock('form')
export const MotionArticle = animatedBlock('article', true)
