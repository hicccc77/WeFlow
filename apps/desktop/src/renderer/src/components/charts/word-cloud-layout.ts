import { HEAT_LEVELS } from './chart-scale.ts'

export type CloudTerm = { term: string; count: number | null }
/** The report's three text inks; the most frequent word always wears the counts ink. */
export type CloudInk = 'quantity' | 'time' | 'people'
/** A placed word: the centre of its box, its size and ink; a vertical word stacks upright, one character per line. */
export type PlacedWord = { term: string; count: number; x: number; y: number; fontSize: number; level: number; vertical: boolean; ink: CloudInk }
/** The advance width in px of `text` set at `fontSize` in the weight of `level`. */
export type TextMeasure = (text: string, fontSize: number, level: number) => number
export type WordCloudOptions = {
  width: number
  height: number
  maxTerms?: number
  /** The smallest size a word is set at. Default 12. */
  minFont?: number
  /** The largest size the most frequent word may take. Default 30% of the inner height, at most 128. */
  maxFont?: number
  /** Clear space kept inside the frame's edge. Default 12. */
  inset?: number
  /** Default: estimateTextWidth. */
  measure?: TextMeasure
}

export const WORD_CLOUD_MAX_TERMS = 100
/** The least frequent word is set at this fraction of the most frequent word's size. */
export const CLOUD_MIN_SCALE = 0.3

/** Frequent words are set heavier; the weight per level is shared by the measure and the render. */
const WEIGHTS = [500, 500, 600, 650, 700] as const
export const cloudWeight = (level: number) => WEIGHTS[Math.max(0, Math.min(HEAT_LEVELS, Math.round(level)))]

/** Terms with a positive count, merged by term, descending by count then term. */
export function cloudTerms(terms: readonly CloudTerm[], limit = WORD_CLOUD_MAX_TERMS): { term: string; count: number }[] {
  const merged = new Map<string, number>()
  for (const { term, count } of terms) {
    const text = term.trim()
    if (!text || typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue
    merged.set(text, (merged.get(text) ?? 0) + count)
  }
  return [...merged].map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0))
    .slice(0, limit)
}

/** Square-root position of `count` between `min` and `max`, 0..1: area, not height, grows with the count. */
function cloudRatio(count: number, min: number, max: number): number {
  if (max <= min) return 1
  return Math.max(0, Math.min(1, (Math.sqrt(count) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min))))
}

/** Square-root font scale: area, not height, grows with the count. */
export function cloudFontSize(count: number, min: number, max: number, minFont: number, maxFont: number): number {
  if (max <= min) return Math.round((minFont + maxFont) / 2)
  return Math.round(minFont + cloudRatio(count, min, max) * (maxFont - minFont))
}

/** Rough text box: CJK glyphs are square, emoji a little wider, Latin and digits about 0.6em wide. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let em = 0
  for (const char of text) em += /\p{Extended_Pictographic}/u.test(char) ? 1.2 : /[⺀-鿿가-힯＀-￯]/u.test(char) ? 1 : /[A-Z0-9mwMW]/.test(char) ? 0.68 : 0.56
  return Math.max(1, em) * fontSize
}

const estimateMeasure: TextMeasure = (text, fontSize) => estimateTextWidth(text, fontSize)

/** Han phrases of two to six characters may stand vertically, upright, one character per line. */
const VERTICAL_TERM = /^\p{Script=Han}{2,6}$/u
/** Han glyphs fill about one em; anything else needs room for ascenders and descenders. */
const HAN_LINE = /^[\p{Script=Han}\p{P}]+$/u

/** The ink box of a word at `fontSize`; a vertical word is one em wide and one em per character tall. */
export function cloudWordBox(term: string, fontSize: number, level: number, vertical: boolean, measure: TextMeasure = estimateMeasure): { width: number; height: number } {
  if (vertical) return { width: fontSize, height: [...term].length * fontSize }
  return { width: measure(term, fontSize, level), height: fontSize * (HAN_LINE.test(term) ? 1.02 : 1.16) }
}

/** Clear space around each word, a little wider around big ones. */
const wordGap = (fontSize: number) => Math.max(2, fontSize * 0.06)

/** FNV-1a: one stable number per term, so its ink, orientation and first direction never change between layouts. */
function termHash(term: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < term.length; index++) {
    hash ^= term.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** Half the words keep the counts ink; the rest share the time and people inks. */
const INKS: readonly CloudInk[] = ['quantity', 'quantity', 'time', 'people']

type Rect = { left: number; top: number; right: number; bottom: number }
const BUCKET = 48

/** Side in px of the cells that remember where placed boxes cover the frame completely. */
const COVER = 4

/**
 * Placed boxes bucketed on a coarse grid, so a probe only tests its neighbours, plus a fine
 * grid of fully covered cells: a centre inside one is inside a placed box, so it is skipped
 * without any test. Plain loops: this is the hot path.
 */
function occupancy(width: number, height: number) {
  const cols = Math.max(1, Math.ceil(width / BUCKET)), rows = Math.max(1, Math.ceil(height / BUCKET))
  const buckets: Rect[][] = Array.from({ length: cols * rows }, () => [])
  const cell = (value: number, limit: number) => Math.max(0, Math.min(limit - 1, Math.floor(value / BUCKET)))
  const coverCols = Math.max(1, Math.ceil(width / COVER)), coverRows = Math.max(1, Math.ceil(height / COVER))
  const covered = new Uint8Array(coverCols * coverRows)
  return {
    covered(x: number, y: number): boolean {
      const col = Math.floor(x / COVER), row = Math.floor(y / COVER)
      return col >= 0 && row >= 0 && col < coverCols && row < coverRows && covered[row * coverCols + col] === 1
    },
    free(left: number, top: number, right: number, bottom: number): boolean {
      for (let row = cell(top, rows), lastRow = cell(bottom, rows); row <= lastRow; row++) {
        for (let col = cell(left, cols), lastCol = cell(right, cols); col <= lastCol; col++) {
          const bucket = buckets[row * cols + col]
          for (let index = 0; index < bucket.length; index++) {
            const other = bucket[index]
            if (left < other.right && right > other.left && top < other.bottom && bottom > other.top) return false
          }
        }
      }
      return true
    },
    add(box: Rect) {
      for (let row = cell(box.top, rows), lastRow = cell(box.bottom, rows); row <= lastRow; row++) {
        for (let col = cell(box.left, cols), lastCol = cell(box.right, cols); col <= lastCol; col++) buckets[row * cols + col].push(box)
      }
      const lastCol = Math.min(coverCols, Math.floor(box.right / COVER)), lastRow = Math.min(coverRows, Math.floor(box.bottom / COVER))
      for (let row = Math.max(0, Math.ceil(box.top / COVER)); row < lastRow; row++) {
        for (let col = Math.max(0, Math.ceil(box.left / COVER)); col < lastCol; col++) covered[row * coverCols + col] = 1
      }
    }
  }
}

/** No set of boxes packs tighter than this share of the frame (a full layout reaches about 0.57). */
const PACKABLE = 0.72

/** Spacing in px between rings and between probes along a ring. */
const RING_STEP = 4
const PROBE_STEP = 4

type Probes = { x: Float64Array; y: Float64Array; ringStart: Int32Array; halfWidth: number; halfHeight: number; rings: number }

/**
 * Where a word's centre is tried, nearest the middle first: rings shaped like the frame
 * (wordcloud2's rectangle, so the cloud grows into the corners instead of an ellipse),
 * each walked clockwise from its top-left corner.
 */
function probeRings(cx: number, cy: number, halfWidth: number, halfHeight: number): Probes {
  const rings = Math.max(1, Math.ceil(Math.min(halfWidth, halfHeight) / RING_STEP))
  const xs: number[] = [cx], ys: number[] = [cy], starts: number[] = [0]
  for (let ring = 1; ring <= rings; ring++) {
    starts.push(xs.length)
    const a = halfWidth * ring / rings, b = halfHeight * ring / rings
    const perimeter = 4 * (a + b)
    const count = Math.max(8, Math.ceil(perimeter / PROBE_STEP))
    for (let index = 0; index < count; index++) {
      let t = index / count * perimeter
      if (t < 2 * a) { xs.push(cx - a + t); ys.push(cy - b); continue }
      t -= 2 * a
      if (t < 2 * b) { xs.push(cx + a); ys.push(cy - b + t); continue }
      t -= 2 * b
      if (t < 2 * a) { xs.push(cx + a - t); ys.push(cy + b); continue }
      xs.push(cx - a); ys.push(cy + b - (t - 2 * a))
    }
  }
  starts.push(xs.length)
  return { x: Float64Array.from(xs), y: Float64Array.from(ys), ringStart: Int32Array.from(starts), halfWidth, halfHeight, rings }
}

type Frame = { width: number; height: number; minFont: number; measure: TextMeasure; bounds: Rect; probes: Probes }

/**
 * The first free spot for a box of half size `halfW` × `halfH` (plus `gap` all round), ring
 * by ring from the centre, each ring entered at `phase` of its way round. Null when none.
 */
function findSpot(frame: Frame, occupied: ReturnType<typeof occupancy>, halfW: number, halfH: number, gap: number, phase: number): Rect | null {
  const { probes, bounds } = frame
  // How far from the centre this word's centre may go and still stay inside the frame.
  const reachX = probes.halfWidth - halfW, reachY = probes.halfHeight - halfH
  if (reachX < 0 || reachY < 0) return null
  for (let ring = 0; ring <= probes.rings; ring++) {
    // Once a whole ring lies beyond that reach, so do all the later ones.
    if (probes.halfWidth * ring / probes.rings > reachX && probes.halfHeight * ring / probes.rings > reachY) return null
    const start = probes.ringStart[ring], count = probes.ringStart[ring + 1] - start
    const offset = Math.floor(phase * count)
    for (let step = 0; step < count; step++) {
      const index = start + (offset + step) % count
      const x = probes.x[index], y = probes.y[index]
      if (x - halfW < bounds.left || x + halfW > bounds.right || y - halfH < bounds.top || y + halfH > bounds.bottom || occupied.covered(x, y)) continue
      if (occupied.free(x - halfW - gap, y - halfH - gap, x + halfW + gap, y + halfH + gap)) {
        return { left: x - halfW - gap, top: y - halfH - gap, right: x + halfW + gap, bottom: y + halfH + gap }
      }
    }
  }
  return null
}

type CloudWord = { term: string; count: number; scale: number; level: number; ink: CloudInk; phase: number; orientations: readonly boolean[] }

/**
 * Every word at `top` px for the most frequent one, biggest first. Strict: null as soon as a
 * word finds no place; otherwise a word that fits nowhere is left out.
 */
function placeWords(words: readonly CloudWord[], top: number, frame: Frame, strict: boolean): PlacedWord[] | null {
  const occupied = occupancy(frame.width, frame.height)
  const placed: PlacedWord[] = []
  for (const word of words) {
    const fontSize = Math.max(frame.minFont, Math.round(top * word.scale))
    const gap = wordGap(fontSize)
    let spot: Rect | null = null, vertical = false
    for (const orientation of word.orientations) {
      const box = cloudWordBox(word.term, fontSize, word.level, orientation, frame.measure)
      spot = findSpot(frame, occupied, box.width / 2, box.height / 2, gap, word.phase)
      if (spot) { vertical = orientation; break }
    }
    if (!spot) {
      if (strict) return null
      continue
    }
    occupied.add(spot)
    const x = (spot.left + spot.right) / 2, y = (spot.top + spot.bottom) / 2
    placed.push({ term: word.term, count: word.count, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, fontSize, level: word.level, vertical, ink: word.ink })
  }
  return placed
}

/**
 * A cloud that fills its frame, like ChatLab's: the largest sizes at which every word still
 * finds a place (to within a pixel), placed biggest first on rings shaped like the frame.
 * About a third of the shorter Han phrases stand vertically, and any of them that no longer
 * fits lying down tries standing up. When even the smallest size cannot hold every word,
 * the least frequent ones are left out rather than overlapped. Same input, same layout.
 */
export function layoutWordCloud(terms: readonly CloudTerm[], options: WordCloudOptions): PlacedWord[] {
  const { width, height, maxTerms = WORD_CLOUD_MAX_TERMS, minFont = 12, inset = 12, measure = estimateMeasure } = options
  const items = cloudTerms(terms, maxTerms)
  const innerWidth = width - 2 * inset, innerHeight = height - 2 * inset
  if (!items.length || !(innerWidth > 0) || !(innerHeight > 0)) return []
  const max = items[0].count, min = items[items.length - 1].count
  const words: CloudWord[] = items.map((item, rank) => {
    const hash = termHash(item.term)
    const ratio = max === min ? 1 : (item.count - min) / (max - min)
    const standing = rank >= 3 && VERTICAL_TERM.test(item.term)
    const upright = standing && (hash >>> 8) % 10 < 3
    return {
      term: item.term,
      count: item.count,
      scale: CLOUD_MIN_SCALE + (1 - CLOUD_MIN_SCALE) * cloudRatio(item.count, min, max),
      level: Math.max(1, Math.ceil(Math.sqrt(ratio) * HEAT_LEVELS)),
      ink: rank === 0 ? 'quantity' : INKS[hash % INKS.length],
      phase: ((hash >>> 16) % 997) / 997,
      orientations: !standing ? [false] : upright ? [true, false] : [false, true]
    }
  })
  const frame: Frame = {
    width, height, minFont, measure,
    bounds: { left: inset, top: inset, right: width - inset, bottom: height - inset },
    probes: probeRings(width / 2, height / 2, innerWidth / 2, innerHeight / 2)
  }
  // The most frequent word may grow until it alone spans the frame, or reaches the cap.
  const perPixel = Math.max(0.5, measure(words[0].term, 100, words[0].level) / 100)
  const cap = options.maxFont ?? Math.min(innerHeight * 0.3, 128)
  let ceiling = Math.max(minFont, Math.min(cap, (innerWidth - 8) / perPixel, innerHeight / 1.3))
  // Words whose ink alone would cover more than PACKABLE of the frame can never all fit,
  // so those sizes are ruled out from the areas alone, without trying to place anything.
  const inkArea = (top: number) => words.reduce((sum, word) => {
    const box = cloudWordBox(word.term, Math.max(minFont, Math.round(top * word.scale)), word.level, false, measure)
    return sum + box.width * box.height
  }, 0)
  const packable = PACKABLE * innerWidth * innerHeight
  if (inkArea(ceiling) > packable) {
    let low = minFont, high = ceiling
    while (high - low > 1) {
      const middle = (low + high) / 2
      if (inkArea(middle) > packable) high = middle
      else low = middle
    }
    ceiling = low
  }
  const fits = (top: number) => placeWords(words, top, frame, true)
  let best = fits(ceiling)
  if (best) return best
  best = fits(minFont)
  if (!best) return placeWords(words, minFont, frame, false) ?? []
  let low = minFont, high = ceiling
  while (high - low > 1) {
    const middle = (low + high) / 2
    const placed = fits(middle)
    if (placed) { low = middle; best = placed }
    else high = middle
  }
  return best
}

export function wordCloudSummary(title: string, terms: readonly CloudTerm[]): string {
  const items = cloudTerms(terms, 5)
  if (!items.length) return `${title}：暂无词汇`
  return `${title}：最常见的词是 ${items.map(item => `${item.term}（${item.count}）`).join('、')}`
}
