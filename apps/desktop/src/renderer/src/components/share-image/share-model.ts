/**
 * Share images (聊天海报, AI 总结, AI 回复): the themes they pick from and their file names.
 * Palettes live here, not in CSS, so every sheet reads them as --share-* variables.
 */

/**
 * A share image is an exported picture, so its palette is fixed per theme and does not
 * follow the app's light/dark tokens: the backdrop around the card (any CSS
 * background, gradients included), the card, both bubbles (an outgoing bubble may
 * be a gradient), text, the accent for the header and time chips, and hairlines.
 */
export type SharePalette = {
  backdrop: string; paper: string; in: string; inText: string; out: string; outText: string
  text: string; muted: string; accent: string; line: string
}
export type ShareTheme = { id: string; label: string; palette: SharePalette }
export const SHARE_THEMES: readonly ShareTheme[] = [
  { id: 'aurora', label: '极光', palette: { backdrop: 'radial-gradient(120% 80% at 0% 0%, #c7d2fe 0%, transparent 60%), radial-gradient(100% 70% at 100% 100%, #a5f3fc 0%, transparent 55%), linear-gradient(135deg, #eef2ff, #ecfeff)', paper: 'rgba(255, 255, 255, .86)', in: '#f1f5f9', inText: '#0f172a', out: 'linear-gradient(135deg, #6366f1, #06b6d4)', outText: '#ffffff', text: '#0f172a', muted: '#64748b', accent: '#6366f1', line: 'rgba(99, 102, 241, .14)' } },
  { id: 'sunset', label: '日落', palette: { backdrop: 'linear-gradient(150deg, #fed7aa 0%, #fbcfe8 55%, #ddd6fe 100%)', paper: '#fffaf5', in: '#ffffff', inText: '#3b2a24', out: 'linear-gradient(135deg, #fb923c, #f472b6)', outText: '#ffffff', text: '#3b2a24', muted: '#9a7b6f', accent: '#f97316', line: 'rgba(249, 115, 22, .14)' } },
  { id: 'sakura', label: '樱花', palette: { backdrop: 'radial-gradient(90% 60% at 100% 0%, #fecdd3 0%, transparent 60%), linear-gradient(170deg, #fff1f2, #fce7f3)', paper: '#fffbfc', in: '#fdf2f4', inText: '#4a2532', out: '#f9a8c0', outText: '#4a1d2c', text: '#4a2532', muted: '#a3707f', accent: '#e11d74', line: 'rgba(225, 29, 116, .1)' } },
  { id: 'fresh', label: '清新', palette: { backdrop: 'linear-gradient(160deg, #e6f6f2 0%, #d3eee8 100%)', paper: '#ffffff', in: '#f1f4f5', inText: '#1f2328', out: '#2f9e84', outText: '#ffffff', text: '#1f2328', muted: '#6b7280', accent: '#2f9e84', line: 'rgba(47, 158, 132, .12)' } },
  { id: 'paper', label: '纸张', palette: { backdrop: 'linear-gradient(160deg, #efe4cf 0%, #e4d5b9 100%)', paper: '#fbf6ec', in: '#ffffff', inText: '#3b3226', out: '#d8b47e', outText: '#2b2116', text: '#3b3226', muted: '#8a7a63', accent: '#a47b3f', line: 'rgba(120, 90, 40, .14)' } },
  { id: 'night', label: '夜色', palette: { backdrop: 'radial-gradient(100% 70% at 0% 0%, #312e81 0%, transparent 60%), radial-gradient(90% 60% at 100% 100%, #0e7490 0%, transparent 55%), #0b1020', paper: 'rgba(19, 26, 43, .92)', in: '#222c45', inText: '#e6ecff', out: 'linear-gradient(135deg, #6c7cff, #8b5cf6)', outText: '#ffffff', text: '#e6ecff', muted: '#93a0c4', accent: '#a5b4fc', line: 'rgba(165, 180, 252, .14)' } },
  { id: 'mono', label: '极简', palette: { backdrop: 'linear-gradient(180deg, #f4f4f5 0%, #e4e4e7 100%)', paper: '#ffffff', in: '#f4f4f5', inText: '#18181b', out: '#18181b', outText: '#fafafa', text: '#18181b', muted: '#71717a', accent: '#18181b', line: 'rgba(24, 24, 27, .08)' } },
  { id: 'mint', label: '薄荷', palette: { backdrop: 'linear-gradient(160deg, #dcfce7 0%, #ccfbf1 100%)', paper: '#f6fffa', in: '#ffffff', inText: '#17352a', out: '#86efac', outText: '#10240a', text: '#17352a', muted: '#5d7d6e', accent: '#16a34a', line: 'rgba(22, 163, 74, .12)' } }
]

/** The theme's palette as the --share-* custom properties share-image.css (and each image's own sheet) reads. */
export function shareThemeStyle(id: string): Record<string, string> {
  const palette = (SHARE_THEMES.find(theme => theme.id === id) ?? SHARE_THEMES[0]!).palette
  return {
    '--share-backdrop': palette.backdrop, '--share-paper': palette.paper, '--share-in': palette.in, '--share-in-text': palette.inText,
    '--share-out': palette.out, '--share-out-text': palette.outText, '--share-text': palette.text, '--share-muted': palette.muted,
    '--share-accent': palette.accent, '--share-line': palette.line
  }
}

/** "AI总结-项目群-20261007.png"; Main sanitises it again. */
export function shareImageFileName(prefix: string, name: string, now = new Date()): string {
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_').trim().slice(0, 40)
  return `${prefix}-${safe || '会话'}-${stamp}.png`
}
