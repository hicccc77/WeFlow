/** Hidden, offline rendering of the production media-fill progress component. */
const path = require('node:path'), { createRequire } = require('node:module'), { pathToFileURL } = require('node:url'), { spawn } = require('node:child_process')
const desktop = path.resolve(__dirname, '..'), req = createRequire(path.join(desktop, 'package.json'))
async function main() {
  const generated = process.env.ALPHA_TEST_GENERATED_DIR, evidence = process.env.ALPHA_TEST_EVIDENCE_DIR
  if (!generated || !evidence) throw Error('Run through npm run cache:run')
  const { build } = await import(pathToFileURL(req.resolve('vite')).href)
  const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default
  const tailwind = (await import(pathToFileURL(req.resolve('@tailwindcss/vite')).href)).default
  const fixture = path.join(__dirname, 'fixtures/cdn-fill')
  await build({ configFile: false, base: './', root: fixture, plugins: [react(), tailwind()],
    resolve: { alias: { '@': path.join(desktop, 'src/renderer/src') } }, build: { outDir: path.join(generated, 'dist'), emptyOutDir: false } })
  for (const scenario of ['light', 'dark', 'light-narrow']) {
    const env = { ...process.env, ALPHA_CDN_CASE: scenario }; delete env.ELECTRON_RUN_AS_NODE
    await new Promise((resolve, reject) => {
      const child = spawn(req('electron'), [path.join(fixture, 'run.cjs')], { env, stdio: 'inherit', windowsHide: true })
      child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error(`${scenario}: ${code}; evidence ${evidence}`)))
    })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
