// Run with Electron, not the WeFlow-Lite frontend. Both windows remain hidden.
const { app, BrowserWindow } = require('electron')
const { readFileSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { stripTypeScriptTypes } = require('node:module')
const assert = require('node:assert/strict')
const root = join(__dirname, '../src/renderer/src/features/chat')
const source = readFileSync(join(root, 'record-window-styles.ts'), 'utf8').replace('export function', 'function')
const compiled = stripTypeScriptTypes(source)
const openSource = readFileSync(join(root, 'record-window.ts'), 'utf8').replace(/^import .*$/gm, '').replace('export function', 'function')
const css = ['message-rich-content.css', 'record-window.css'].map(name => readFileSync(join(root, 'styles', name), 'utf8')).join('\n')
app.whenReady().then(async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'weflow-lite-record-style-'))
  app.once('will-quit', () => rmSync(fixture, { recursive: true, force: true }))
  writeFileSync(join(fixture, 'index.html'), '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; style-src \'self\' \'unsafe-inline\'"></head><body></body></html>')
  const owner = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  owner.webContents.on('console-message', event => console.log(event.message))
  owner.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  await owner.loadFile(join(fixture, 'index.html'))
  const result = await owner.webContents.executeJavaScript(compiled + stripTypeScriptTypes(openSource) + `
    (() => {
      const parsed = new CSSStyleSheet(); parsed.replaceSync(${JSON.stringify(css)});
      const sourceStyle = document.createElement('style'); document.head.append(sourceStyle);
      for (const rule of parsed.cssRules) sourceStyle.sheet.insertRule(rule.cssText, sourceStyle.sheet.cssRules.length);
      const host = openRecordWindow('聊天记录', () => {});
      const doc = host.container.ownerDocument;
      const child = doc.defaultView;
      host.container.innerHTML = '<section class="record-window"><header><h1>聊天记录</h1></header><ol class="message-record-items"><li><span class="record-sender-avatar">A</span></li></ol></section>';
      const get = selector => child.getComputedStyle(doc.querySelector(selector));
      const first = { title: get('h1').fontSize, list: get('ol').listStyleType, avatar: get('span').width, sourceText: sourceStyle.textContent };
      sourceStyle.sheet.insertRule('.record-window h1 { font-size: 19px; }', sourceStyle.sheet.cssRules.length);
      copyRecordWindowStyles(document, doc);
      const updated = get('h1').fontSize;
      const copies = doc.querySelectorAll('[data-record-window-style]').length;
      host.dispose();
      return { first, updated, copies };
    })()
  `)
  assert.deepEqual(result.first, { title: '18px', list: 'none', avatar: '42px', sourceText: '' })
  assert.equal(result.updated, '19px')
  assert.equal(result.copies, 1)
  console.log('PASS: hidden Electron popup retains CSSOM-only title, list and avatar styles; refresh replaces styles without duplication.')
  owner.destroy()
  app.quit()
}).catch(error => { console.error(error); app.exit(1) })
