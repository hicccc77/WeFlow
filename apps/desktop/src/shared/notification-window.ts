import type { NotificationPosition } from './notification-settings'

/** Channels between Main and the notification window; nothing else is exposed to it. */
export const NOTIFICATION_WINDOW_CHANNELS = {
  show: 'weflow-lite:notification-window:show',
  reveal: 'weflow-lite:notification-window:reveal',
  luma: 'weflow-lite:notification-window:luma',
  ready: 'weflow-lite:notification-window:ready',
  layout: 'weflow-lite:notification-window:layout',
  hiding: 'weflow-lite:notification-window:hiding',
  closed: 'weflow-lite:notification-window:closed',
  activate: 'weflow-lite:notification-window:activate'
} as const

/**
 * `liquid`: a native refraction panel sits under the transparent window, the card only
 * draws text, rim light and tint. `acrylic`: Windows 11's acrylic fills the window.
 * `solid`: neither is available (Windows 10 without the native panel), the card paints
 * its own frosted fill.
 */
export type NotificationSurface = 'liquid' | 'acrylic' | 'solid'

export type NotificationCard = {
  /** Delivery id; the window answers with it so a late reply never acts on a newer card. */
  id: number
  kind: 'message' | 'job'
  title: string
  body: string
  /** A data: URL; messages fall back to the name's first letter. */
  avatar?: string
  /** Job cards: the outcome colour of their dot. */
  tone?: 'success' | 'progress' | 'warning'
  /** HH:mm, already formatted by Main. */
  time: string
  more: number
  position: NotificationPosition
  surface: NotificationSurface
  theme: 'light' | 'dark'
  durationMs: number
}

/** Card-local layout boxes in CSS px; band ids are fixed so luma replies can be matched. */
export type NotificationRect = { x: number; y: number; width: number; height: number }
export type NotificationLayout = {
  id: number
  card: NotificationRect
  bands: Array<NotificationRect & { id: number }>
  /** Whole content height, the window is sized to it. */
  height: number
}

export const NOTIFICATION_BAND = { card: 0, title: 1, body: 2 } as const

/** Mean colour and the dark/light luma tails (0-255) of the glass behind one band. */
export type NotificationLumaBand = { r: number; g: number; b: number; darkTail: number; lightTail: number }
export type NotificationLuma = Record<string, NotificationLumaBand>

export type WeFlowLiteNotificationWindowBridge = {
  onShow(listener: (card: NotificationCard) => void): () => void
  onReveal(listener: (id: number) => void): () => void
  onLuma(listener: (luma: NotificationLuma) => void): () => void
  ready(): void
  layout(layout: NotificationLayout): void
  hiding(id: number): void
  closed(id: number): void
  activate(id: number): void
}
