import { BrowserWindow } from 'electron'
import { splashDocument } from './splash-document.ts'
import type { WindowTheme } from './window-state.ts'
import { handoffStartupWindow } from './startup-handoff.ts'
import { PRODUCT_NAME } from '../shared/brand.ts'

/** In memory only: the splash keeps nothing and shares no session with the app. */
const SPLASH_PARTITION = 'weflow-lite-splash'

type PreparationProgress = { completed: number; total: number }
export type SplashWindow = { stage(text: string, progress: number, measured?: PreparationProgress): void; revealTo(main: BrowserWindow, canReveal: () => boolean, prepareMain?: () => void): Promise<boolean>; close(): void }

/** Opens the splash at once; `stage` names what is starting, `close` drops it when the main window shows. */
export function openSplashWindow(options: { theme: WindowTheme; version: string; logo?: string; icon: string }): SplashWindow {
  const window = new BrowserWindow({
    icon: options.icon,
    width: 680,
    height: 440,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: options.theme === 'dark' ? '#191917' : '#ffffff',
    webPreferences: { partition: SPLASH_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  let loaded = false
  let closed = false
  let retirement: Promise<boolean> | undefined
  let latest: { text: string; progress: number; measured?: PreparationProgress } = { text: '正在启动…', progress: 0 }
  let updates = Promise.resolve()
  const paint = () => {
    if (!loaded || window.isDestroyed()) return
    updates = updates.then(async () => {
      if (window.isDestroyed() || retirement) return
      const { text, progress, measured } = latest
      await window.webContents.executeJavaScript(`(() => {
        const stage = document.getElementById('stage');
        const bar = document.getElementById('progress');
        const measured = ${JSON.stringify(measured ?? null)};
        if (stage.textContent !== ${JSON.stringify(text)}) stage.textContent = ${JSON.stringify(text)};
        document.documentElement.style.setProperty('--fill', '${Math.round(progress * 10000) / 100}%');
        bar.classList.toggle('measured', Boolean(measured));
        if (measured) {
          bar.style.setProperty('--measured', (measured.completed / measured.total * 100) + '%');
          bar.setAttribute('aria-valuemax', String(measured.total));
          bar.setAttribute('aria-valuenow', String(measured.completed));
        } else {
          bar.removeAttribute('aria-valuemax');
          bar.removeAttribute('aria-valuenow');
        }
      })()`)
    }).catch(() => undefined)
  }
  window.webContents.once('did-finish-load', () => { loaded = true; paint() })
  window.once('ready-to-show', () => { if (!window.isDestroyed() && !closed && !retirement) window.show() })
  void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashDocument(options))}`).catch(() => undefined)
  return {
    stage: (text, progress, measured) => {
      if (window.isDestroyed() || retirement) return
      latest = { text, progress: Number.isFinite(progress) ? Math.max(latest.progress, Math.min(1, progress)) : latest.progress, measured }
      paint()
    },
    revealTo: (main, canReveal, prepareMain) => retirement ??= (async () => {
      const current = () => !closed && canReveal()
      let reduced = true
      if (loaded && !window.isDestroyed() && current()) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          // Finish the real progress first. Bounded so a renderer/compositor stall cannot hide the app.
          reduced = await Promise.race([
            updates.then(() => window.webContents.executeJavaScript(`(async () => {
              const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
              document.getElementById('stage').textContent = '准备就绪';
              const bar = document.getElementById('progress');
              bar.setAttribute('aria-valuemax', '100');
              bar.setAttribute('aria-valuenow', '100');
              document.documentElement.classList.add('finishing');
              document.documentElement.style.setProperty('--fill', '100%');
              document.querySelector('.wordmark-fill').getBoundingClientRect();
              if (!reduced) {
                await Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished));
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              }
              return reduced;
            })()`)),
            new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), 400) })
          ])
        } catch { /* Deliver the ready page even if the splash renderer went away. */ }
        finally { clearTimeout(timer) }
      }
      if (!reduced && !main.isDestroyed() && current()) {
        // The native compositor fades the window; the small content movement preserves reading geometry.
        void main.webContents.executeJavaScript(`document.querySelector('.app-window')?.animate([{transform:'translateY(6px)'},{transform:'none'}],{duration:440,easing:'cubic-bezier(.22,1,.36,1)'})`).catch(() => undefined)
      }
      return handoffStartupWindow({ main, card: window, canReveal: current, prepareMain, animate: !reduced && (process.platform === 'win32' || process.platform === 'darwin') })
    })(),
    close: () => { closed = true; if (!window.isDestroyed()) window.destroy() }
  }
}
