import type { WindowTheme } from './window-state.ts'
import { PRODUCT_NAME } from '../shared/brand.ts'

const LOGO = /^data:image\/(?:svg\+xml|png);base64,[A-Za-z0-9+/]+={0,2}$/

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

/**
 * WeFlow-Lite's white / obsidian opening. An outlined wordmark fills at real start-up milestones;
 * Main supplies the actual stage. No simulated percentage, script or external requests.
 */
export function splashDocument({ theme, version, logo }: { theme: WindowTheme; version: string; logo?: string }): string {
  const mark = logo && LOGO.test(logo) ? `<img class="mark" src="${logo}" alt="">` : '<span class="mark" aria-hidden="true"></span>'
  const letters = [...PRODUCT_NAME].map(letter => `<span class="letter">${letter}</span>`).join('')
  return `<!doctype html><html lang="zh-CN" data-theme="${theme === 'dark' ? 'dark' : 'light'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${PRODUCT_NAME}</title><style>
:root{color-scheme:light;--fill:0%;--bg:#ffffff;--fg:#292a2e;--muted:#82828a;--line:#eeeeef;--outline:#bdb7ad;--accent:#b39a77;--metal:#968166;--light:#cebc9f}
:root[data-theme="dark"]{color-scheme:dark;--bg:#191917;--fg:#eeeae2;--muted:#b5aea1;--line:#3a3832;--outline:#9c875f;--accent:#ddc397;--metal:#b89b60;--light:#fff1d4;--glow:rgb(215 191 145 / 8%)}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{overflow:hidden;background:var(--bg);color:var(--fg);font:13px/1.5 "Segoe UI Variable","Segoe UI","Microsoft YaHei UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;-webkit-app-region:drag;user-select:none}
.splash{position:relative;isolation:isolate;display:flex;flex-direction:column;width:100%;height:100%;padding:44px 52px 48px;overflow:hidden;background:var(--bg)}
.header{display:flex;align-items:center;justify-content:space-between;gap:20px;color:var(--muted);animation:rise .8s cubic-bezier(.16,1,.3,1) both}
.signature{display:flex;align-items:center;gap:8px;font-size:9px;font-weight:400;letter-spacing:.24em}
.mark{display:block;width:20px;height:20px;border-radius:5px}
.version{font:9px/1.5 ui-monospace,Consolas,monospace;letter-spacing:.12em}
.brand{position:relative;display:flex;flex:1;min-height:0;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:0 0 8px;animation:rise .9s cubic-bezier(.16,1,.3,1) .12s both}
.orbits{position:absolute;width:320px;height:190px;pointer-events:none;opacity:.4}
.orbit{position:absolute;inset:0;border:1px solid color-mix(in srgb,var(--accent) 16%,transparent);border-radius:50%;transform:rotate(30deg);animation:orbit-drift 16s ease-in-out infinite alternate}
.orbit:last-child{transform:rotate(-42deg);inset:0 28px;animation:orbit-return 20s ease-in-out infinite alternate}
.orbit:last-child::after{content:'';position:absolute;top:15%;right:11%;width:3px;height:3px;border-radius:50%;background:var(--metal)}
h1.wordmark{position:relative;width:max-content;max-width:100%;margin:0;font-family:"Segoe UI Variable Display","Segoe UI Variable","Segoe UI Light","Segoe UI",-apple-system,Roboto,Helvetica,sans-serif;font-size:clamp(32px,8.5vw,56px);font-weight:200;line-height:1.2}
.wordmark-outline,.wordmark-fill{display:flex;justify-content:center;gap:4px;width:100%}
.letter{display:block;flex:0 0 auto}
.wordmark-outline{color:transparent;-webkit-text-stroke:.4px var(--outline)}
.wordmark-fill{position:absolute;inset:0;color:var(--accent);clip-path:inset(-.2em calc(100% - var(--fill)) -.2em 0);transition:clip-path .65s cubic-bezier(.22,1,.36,1)}
.finishing .wordmark-fill,.finishing .bar i{transition-duration:.28s}
.footer{position:relative;width:180px;align-self:center;animation:rise .9s cubic-bezier(.16,1,.3,1) .25s both}
.bar{height:3px;overflow:hidden;border-radius:2px;background:var(--line)}
.bar i{display:block;width:var(--measured,0%);height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--metal),var(--accent));transition:width .25s ease}
.bar:not(.measured) i{width:38%;animation:prepare-pulse 1.4s ease-in-out infinite}
.finishing .bar i{width:100%;animation:none}
.status{position:relative;display:flex;align-items:center;justify-content:center;color:var(--muted);text-align:center}
#stage{min-width:0;min-height:20px;margin:0;font-size:10px;font-weight:300;letter-spacing:.12em;line-height:2;overflow-wrap:anywhere}
@keyframes rise{from{opacity:0;transform:translateY(8px)}}
@keyframes prepare-pulse{0%,100%{opacity:.5;transform:translateX(0)}50%{opacity:1;transform:translateX(155%)}}
@keyframes orbit-drift{from{transform:rotate(30deg)}to{transform:rotate(-20deg)}}
@keyframes orbit-return{from{transform:rotate(-42deg)}to{transform:rotate(12deg)}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
</style></head><body><main class="splash"><header class="header"><span class="signature">${mark}</span><span class="version">v${escapeHtml(version)}</span></header>
<div class="brand"><div class="orbits" aria-hidden="true"><i class="orbit"></i><i class="orbit"></i></div><h1 class="wordmark" aria-label="${PRODUCT_NAME}"><span class="wordmark-outline" aria-hidden="true">${letters}</span><span class="wordmark-fill" aria-hidden="true">${letters}</span></h1><div class="status"><p id="stage" role="status">正在启动…</p></div></div>
<footer class="footer"><div id="progress" class="bar" role="progressbar" aria-label="启动进度"><i></i></div></footer></main></body></html>`
}
