type Size = { width: number; height: number }
type Rect = Size & { x: number; y: number }

export const DEFAULT_STANDALONE_SIZE: Size = { width: 720, height: 680 }

/** Only dimensions are accepted from window.open; all privileged options stay in Main. */
export function standaloneSizeFromFeatures(features: string): Size {
  const size = { ...DEFAULT_STANDALONE_SIZE }
  for (const entry of features.split(',')) {
    const match = /^\s*(width|height)\s*=\s*(\d+)\s*$/.exec(entry)
    if (!match) continue
    const value = Number(match[2])
    if (Number.isSafeInteger(value) && value > 0) size[match[1] as keyof Size] = value
  }
  return size
}

/** Leave breathing room even on laptop displays and at high Windows scaling. Values are DIP. */
export function standaloneWindowBounds(size: Size, area: Rect) {
  const maxWidth = Math.max(1, Math.floor(Math.min(area.width * .9, area.width - 64)))
  const maxHeight = Math.max(1, Math.floor(Math.min(area.height * .84, area.height - 64)))
  const minWidth = Math.min(420, maxWidth), minHeight = Math.min(280, maxHeight)
  const width = Math.max(minWidth, Math.min(Math.round(size.width), maxWidth))
  const height = Math.max(minHeight, Math.min(Math.round(size.height), maxHeight))
  return { width, height, minWidth, minHeight,
    x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2) }
}
