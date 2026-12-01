import { useCallback, useMemo, useState } from 'react'
import { ChartTooltip } from '../ui/tooltip/ChartTooltip'
import { canvasTextMeasure } from './canvas-text-measure'
import type { ChartAccent } from './chart-scale'
import { wordTooltip } from './chart-tooltips'
import { useChartHover } from './use-chart-hover'
import { useElementSize } from './use-element-size'
import { cloudTerms, cloudWeight, layoutWordCloud, WORD_CLOUD_MAX_TERMS, wordCloudSummary, type CloudTerm, type PlacedWord } from './word-cloud-layout'
import '../ui/ui.css'
import './charts.css'

/** The layout follows the frame in 4px steps, once a resize has settled. */
const SIZE_STEP = 4
const SETTLE_MS = 150

/**
 * Deterministic word cloud of up to 100 terms that fills its frame, like ChatLab's: the frame
 * takes its size from the page, and the words are set as large as that frame allows with every
 * one of them placed, some Han phrases standing upright. Hovering, clicking or arrowing through
 * the words (most frequent first) shows each word's rank and count.
 */
export function WordCloud({ title, terms, emptyText = '暂无词汇', accent }: {
  title: string
  terms: readonly CloudTerm[]
  emptyText?: string
  accent?: ChartAccent
}) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const size = useElementSize(frame, SIZE_STEP, SETTLE_MS)
  const measure = useMemo(() => frame ? canvasTextMeasure(getComputedStyle(frame).fontFamily) : undefined, [frame])
  const words = useMemo(() => size ? layoutWordCloud(terms, { width: size.width, height: size.height, measure }) : [], [terms, size, measure])
  // Ranks follow the full frequency order, so a word that did not fit never shifts the others.
  const ranks = useMemo(() => new Map(cloudTerms(terms, WORD_CLOUD_MAX_TERMS).map((item, index) => [item.term, index + 1])), [terms])
  const content = useCallback((index: number) => {
    const word = words[index]
    return word ? wordTooltip(word.term, word.count, ranks.get(word.term) ?? index + 1) : null
  }, [words, ranks])
  const hover = useChartHover({ count: words.length, label: title, initialIndex: 0, content })
  if (!ranks.size) return <p className="chart-empty">{emptyText}</p>
  return <figure className="chart chart-word-cloud" data-accent={accent}>
    <div className="chart-word-cloud-frame" ref={setFrame}>
      <div className="chart-surface" {...hover.surfaceProps}>
        {size && <svg viewBox={`0 0 ${size.width} ${size.height}`} role="img" aria-label={wordCloudSummary(title, terms)}>
          {words.map((word, index) => <CloudWord key={word.term} word={word} mark={hover.markProps(index)} />)}
        </svg>}
      </div>
    </div>
    <span className="ui-visually-hidden" aria-live="polite">{hover.liveText}</span>
    <ChartTooltip anchor={hover.anchor} visible={hover.visible} accent={accent} content={hover.content} />
  </figure>
}

/** One word at its box centre; a vertical word stacks its characters upright, one per line. */
function CloudWord({ word, mark }: { word: PlacedWord; mark: { 'data-index': number; 'data-active'?: 'true' } }) {
  const { term, x, y, fontSize, level, vertical, ink } = word
  const characters = vertical ? [...term] : []
  const first = y - (characters.length - 1) * fontSize / 2
  return <text className="chart-word" data-level={level} data-ink={ink} {...mark} x={x} y={vertical ? first : y}
    fontSize={fontSize} fontWeight={cloudWeight(level)} textAnchor="middle" dominantBaseline="central">
    {vertical
      ? characters.map((character, index) => <tspan key={index} x={x} y={first + index * fontSize} dominantBaseline="central">{character}</tspan>)
      : term}
  </text>
}
