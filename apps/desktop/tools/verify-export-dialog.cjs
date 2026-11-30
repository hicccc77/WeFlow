/** Hidden production-dialog regression with synthetic bridge responses only. */
const { createRequire } = require('node:module')
const { spawn } = require('node:child_process')
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url')
const desktop = path.resolve(__dirname, '..'), req = createRequire(path.join(desktop, 'package.json'))
async function main() {
  if (!process.env.ALPHA_TEST_GENERATED_DIR || !process.env.ALPHA_TEST_EVIDENCE_DIR) throw Error('Run through tools/dev-cache-run.mjs')
  const directory = path.join(process.env.ALPHA_TEST_GENERATED_DIR, 'export-dialog')
  const evidence = path.join(process.env.ALPHA_TEST_EVIDENCE_DIR, 'export-dialog')
  fs.mkdirSync(directory, { recursive: true }); fs.mkdirSync(evidence, { recursive: true })
  const fixture = path.join(__dirname, 'fixtures/export-dialog')
  const { build } = await import(pathToFileURL(req.resolve('vite')).href)
  const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default
  const tailwind = (await import(pathToFileURL(req.resolve('@tailwindcss/vite')).href)).default
  await build({ configFile: false, base: './', root: fixture, plugins: [react(), tailwind()],
    resolve: { alias: [
      { find: /.*workspace-context(?:\.tsx)?$/, replacement: path.join(__dirname, 'fixtures/agent-page-render/workspace.ts') },
      { find: /.*\/PortalWindow$/, replacement: path.join(fixture, 'window.tsx') },
      { find: '@', replacement: path.join(desktop, 'src/renderer/src') }
    ] }, build: { outDir: path.join(directory, 'dist'), emptyOutDir: false, chunkSizeWarningLimit: 3000 } })
  for (const scenario of ['many-light', 'many-dark', 'capability-retry', 'legacy']) {
    const env = { ...process.env, ALPHA_EXPORT_FIXTURE: directory, ALPHA_EXPORT_EVIDENCE: evidence, ALPHA_EXPORT_SCENARIO: scenario }
    delete env.ELECTRON_RUN_AS_NODE
    await new Promise((resolve, reject) => {
      const child = spawn(req('electron'), [path.join(fixture, 'run.cjs')], { env, stdio: 'inherit', windowsHide: true })
      child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error(`${scenario} failed (${code}); evidence: ${evidence}`)))
    })
  }
  console.log(`4 export dialog scenarios passed; evidence: ${evidence}`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
