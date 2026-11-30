/** Isolated production UI verification. No real account, network or visible window. */
const fs = require('node:fs'), path = require('node:path')
const { createRequire } = require('node:module'), { pathToFileURL } = require('node:url'), { spawn } = require('node:child_process')
const desktop = path.resolve(__dirname, '..'), req = createRequire(path.join(desktop, 'package.json'))
async function main() {
  const { build } = await import(pathToFileURL(req.resolve('vite')).href)
  const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default
  const tailwind = (await import(pathToFileURL(req.resolve('@tailwindcss/vite')).href)).default
  const fixture = path.join(__dirname, 'fixtures/ui-motion')
  const reuse = process.argv[2] === '--reuse'
  const directory = reuse ? path.resolve(process.argv[3]) : path.join(desktop, 'build', `ui-motion-${Date.now()}`)
  fs.mkdirSync(directory, { recursive: true })
  const cache = await import(pathToFileURL(path.join(desktop, '../../tools/dev-cache-maintenance.mjs')).href)
  const root = path.resolve(desktop, '../..')
  const managed = /^apps\/desktop\/build\/ui-motion-\d+$/.test(path.relative(root, directory).replaceAll('\\', '/'))
  const lease = managed ? await cache.beginCacheEntry(root, directory, 'ui-test') : { finish: async () => {} }
  let successful = false
  try {
  if (!reuse) await build({ configFile: false, base: './', root: fixture, plugins: [react(), tailwind()], resolve: { alias: { '@': path.join(desktop, 'src/renderer/src') } },
    build: { outDir: path.join(directory, 'dist'), emptyOutDir: false, chunkSizeWarningLimit: 4000 } })
  const requested = process.argv.slice(reuse ? 4 : 2)
  const cases = requested.length ? requested : ['light', 'dark', 'light-narrow', 'dark-narrow', 'reduced']
  for (const scenario of cases) {
    const env = { ...process.env, ALPHA_UI_MOTION_DIRECTORY: directory, ALPHA_UI_MOTION_CASE: scenario }
    delete env.ELECTRON_RUN_AS_NODE
    await new Promise((resolve, reject) => {
      const child = spawn(req('electron'), [path.join(fixture, 'run.cjs')], { env, stdio: 'inherit', windowsHide: true })
      child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error(`${scenario}: ${code}; evidence ${directory}`)))
    })
  }
  console.log(`${cases.length} UI motion scenarios passed; evidence: ${directory}`)
  successful = true
  } finally { await lease.finish(successful ? 'completed' : 'failed'); cache.scheduleCacheMaintenance(path.resolve(desktop, '../..')) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
