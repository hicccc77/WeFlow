/** Real account-selection hook and menu, synthetic bridge, hidden Chromium, no private host. */
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawn, execFileSync } = require('node:child_process')
const desktop = path.resolve(__dirname, '..')
async function main() {
  const { build } = await import(pathToFileURL(require.resolve('vite')).href)
  const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default
  const fixture = path.join(__dirname, 'fixtures/account-profiles')
  const baseline = process.argv.includes('--baseline')
  const directory = path.join(desktop, 'build', `account-profiles-${baseline ? 'baseline-' : ''}${Date.now()}`)
  const originals = new Map()
  if (baseline) {
    for (const file of ['app/use-account-selection.ts', 'app/AccountMenu.tsx', 'components/workspace/ChatAvatar.tsx']) {
      const relative = `apps/desktop/src/renderer/src/${file}`
      originals.set(path.join(desktop, 'src/renderer/src', file).replaceAll('\\', '/'),
        execFileSync('git', ['show', `HEAD:${relative}`], { cwd: desktop, encoding: 'utf8' }))
    }
  }
  await build({ configFile: false, base: './', root: fixture,
    plugins: [{ name: 'account-profile-baseline', enforce: 'pre', load(id) { return originals.get(id) } }, react()],
    resolve: { alias: { '@': path.join(desktop, 'src/renderer/src') } },
    build: { outDir: path.join(directory, 'dist') } })
  const env = { ...process.env, ALPHA_ACCOUNT_PROFILE_DIRECTORY: directory }
  delete env.ELECTRON_RUN_AS_NODE
  await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [path.join(fixture, 'run.cjs')], { env, stdio: 'inherit', windowsHide: true })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(Error(`Account profiles: ${code}; evidence ${directory}`)))
  })
  console.log(`Account profile scenarios passed; evidence: ${directory}`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
