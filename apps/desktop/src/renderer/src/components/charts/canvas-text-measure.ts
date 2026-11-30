import { cloudWeight, type TextMeasure } from './word-cloud-layout'

const measures = new Map<string, TextMeasure>()

/**
 * Exact advance widths for the word cloud, from a canvas set in the cloud's own font and the
 * weight of each word's level: one measurement per term and weight at 100px, scaled linearly.
 * Undefined without a 2D context, and the layout falls back to its estimate.
 */
export function canvasTextMeasure(fontFamily: string): TextMeasure | undefined {
  if (!fontFamily) return undefined
  const known = measures.get(fontFamily)
  if (known) return known
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return undefined
  const widths = new Map<string, number>()
  const measure: TextMeasure = (text, fontSize, level) => {
    const weight = cloudWeight(level)
    const key = `${weight} ${text}`
    let width = widths.get(key)
    if (width === undefined) {
      context.font = `${weight} 100px ${fontFamily}`
      width = context.measureText(text).width
      widths.set(key, width)
    }
    return width * fontSize / 100
  }
  measures.set(fontFamily, measure)
  return measure
}
