import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')
test('window bootstrap no longer retains the old blue-black surface', () => {
  const main = readFileSync(new URL('../../main/index.ts', import.meta.url), 'utf8')
  const light = css.match(/--background: (#[0-9a-f]{6});/)![1]
  const dark = css.match(/:root\[data-theme="dark"\] \{[^}]*?--background: (#[0-9a-f]{6});/)![1]
  // The window opens in the theme the app last showed, light until one is known.
  assert.ok(main.includes(`const windowBackground = () => lastWindowState.theme === 'dark' ? '${dark}' : '${light}'`))
  assert.match(main, /backgroundColor: windowBackground\(\)/)
  assert.ok(readFileSync(new URL('../../main/splash-window.ts', import.meta.url), 'utf8').includes(`backgroundColor: options.theme === 'dark' ? '${dark}' : '${light}'`))
  assert.doesNotMatch(main, /backgroundColor: '#0b1020'/)
})
function luminance(hex: string) {
  const rgb = hex.slice(1).match(/../g)!.map(value => {
    const channel = parseInt(value, 16) / 255
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  })
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
}
function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05)
}
function mix(a: string, b: string, weight: number) {
  const channels = (hex: string) => hex.slice(1).match(/../g)!.map(value => parseInt(value, 16))
  const left = channels(a), right = channels(b)
  return `#${left.map((value, index) => Math.round(value * weight + right[index] * (1 - weight)).toString(16).padStart(2, '0')).join('')}`
}
for (const theme of ['light', 'dark']) {
  test(`${theme} palette has readable normal text, secondary text and action labels`, () => {
    const block = css.match(new RegExp(`:root\\[data-theme="${theme}"\\] \\{([^}]+)\\}`))![1]
    const vars = Object.fromEntries([...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map(match => [match[1], match[2]]))
    for (const surface of ['--background', '--card', '--muted', '--sidebar', '--primary-soft']) {
      for (const text of ['--foreground', '--muted-foreground']) {
        assert.ok(contrast(vars[text], vars[surface]) >= 4.5, `${theme}: ${text} on ${surface}`)
      }
    }
    assert.ok(contrast(vars['--primary-foreground'], vars['--primary']) >= 4.5)
    assert.ok(contrast(vars['--bubble-out-foreground'], vars['--bubble-out']) >= 4.5, `${theme}: sent bubble text`)
    assert.ok(contrast(vars['--foreground'], vars['--bubble-in']) >= 4.5, `${theme}: received bubble text`)
    assert.ok(contrast(vars['--list-selected-foreground'], vars['--list-selected']) >= 4.5, `${theme}: open conversation`)
    assert.ok(contrast(vars['--avatar-fallback-foreground'], vars['--avatar-fallback']) >= 4.5, `${theme}: avatar initial`)
    assert.ok(contrast(vars['--destructive'], vars['--destructive-soft']) >= 4.5)
    assert.ok(contrast(vars['--warning'], vars['--warning-soft']) >= 4.5)
    const charts = readFileSync(new URL('./components/charts/charts.css', import.meta.url), 'utf8')
    const wordMixes = [...charts.matchAll(/\.chart-word\[data-level='[123]'\] \{ fill: color-mix\(in srgb, var\(--word-ink\) (\d+)%, var\(--foreground\)\)/g)]
    assert.equal(wordMixes.length, 3, 'every low-frequency word shade uses the readable foreground')
    assert.match(charts, /\.chart-word \{ --word-ink: var\(--primary-ink\); fill: var\(--word-ink\);/)
    const inks = ['--primary-ink', ...[...charts.matchAll(/\.chart-word\[data-ink='\w+'\] \{ --word-ink: var\((--[\w-]+)\); \}/g)].map(match => match[1])]
    assert.deepEqual(inks, ['--primary-ink', '--accent-time', '--accent-people'], 'words wear the report\'s text inks, never a pale fill')
    for (const ink of inks) {
      for (const weight of [1, ...wordMixes.map(match => Number(match[1]) / 100)]) {
        assert.ok(contrast(mix(vars[ink], vars['--foreground'], weight), vars['--background']) >= 4.5, `${theme}: word-cloud ${ink} shade ${weight}`)
      }
    }
  })
}

test('desktop surfaces use shared tokens rather than a separate hardcoded dark skin', () => {
  assert.doesNotMatch(css.slice(css.indexOf('@theme inline')), /#[0-9a-f]{3,8}\b/i)
  assert.match(css, /prefers-reduced-motion/)
  assert.match(css, /:focus-visible/)
  for (const path of [
    './components/setup.css',
    './features/settings/settings.css',
    './features/settings/ui/settings-ui.css',
    './features/settings/components/account-settings.css',
    './app/app-shell.css',
    './app/app-window.css',
    './components/window/window-chrome.css',
    './components/ui/ui.css',
    './components/application-lock-screen.css',
    './components/appearance-settings.css',
    './components/workspace/shared-panels.css',
    './features/export/export.css',
    './components/charts/charts.css',
    './features/analytics/analytics.css',
    './features/annual/annual.css',
    './features/analytics/aggregate.css',
    './components/charts/comparison-charts.css',
    './features/annual/annual-report/annual-report.css',
    './features/annual/dual-report/dual-report.css',
    './features/annual/picker/friend-picker.css',
    './features/annual/report-shell/report-shell.css',
    './components/ui/select/select.css',
    './components/ui/tooltip/tooltip.css',
    './components/ui/overlay/overlay.css',
    './components/ui/overlay/popover.css',
    './components/ui/confirm/confirm.css',
    './components/ui/date/date-picker.css'
  ]) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), 'utf8'), /#[0-9a-f]{3,8}\b/i)
  }
})

test('report inks, the opaque tooltip and the soft washes stay readable in both themes', () => {
  for (const theme of ['light', 'dark']) {
    const block = css.match(new RegExp(`:root\\[data-theme="${theme}"\\] \\{([^}]+)\\}`))![1]
    const vars = Object.fromEntries([...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map(match => [match[1], match[2]]))
    const pairs: [string, string, number][] = [
      ['--accent-time', '--background', 4.5], ['--accent-time', '--card', 4.5],
      ['--accent-people', '--background', 4.5], ['--accent-people', '--card', 4.5],
      ['--accent-time-fill', '--card', 3], ['--accent-people-fill', '--card', 3],
      ['--foreground', '--tooltip-surface', 4.5], ['--muted-foreground', '--tooltip-surface', 4.5],
      ['--foreground', '--accent-time-soft', 4.5], ['--muted-foreground', '--accent-time-soft', 4.5],
      ['--foreground', '--accent-people-soft', 4.5], ['--muted-foreground', '--accent-people-soft', 4.5],
      ['--primary-ink', '--tooltip-surface', 4.5]
    ]
    for (const [ink, surface, floor] of pairs) {
      assert.ok(vars[ink] && vars[surface], `${theme}: ${ink} and ${surface} are defined`)
      assert.ok(contrast(vars[ink], vars[surface]) >= floor, `${theme}: ${ink} on ${surface} >= ${floor}`)
    }
    assert.ok(vars['--rule-strong'], `${theme}: --rule-strong is defined`)
    for (const name of ['--glass-surface', '--glass-border', '--glass-highlight', '--shadow-rest', '--shadow-overlay']) {
      assert.match(block, new RegExp(`${name}: [^;]*rgb\\(`), `${theme}: ${name} is defined with alpha`)
    }
  }
})

test('categorical chart tokens exist in both themes as eight distinct hues plus a neutral 其他', () => {
  for (const theme of ['light', 'dark']) {
    const block = css.match(new RegExp(`:root\\[data-theme="${theme}"\\] \\{([^}]+)\\}`))![1]
    const vars = Object.fromEntries([...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map(match => [match[1], match[2]]))
    const tones = Array.from({ length: 8 }, (_, index) => vars[`--chart-${index + 1}`])
    assert.ok(tones.every(Boolean) && vars['--chart-other'], `${theme}: every chart token is defined`)
    assert.equal(new Set([...tones, vars['--chart-other']]).size, 9, `${theme}: tokens are distinct`)
    // Dark steps clear 3:1 on the card; three light steps are paler, so every chart labels its slices.
    if (theme === 'dark') for (const tone of tones) assert.ok(contrast(tone, vars['--card']) >= 3, `dark ${tone} on card`)
  }
})
