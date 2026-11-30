const { spawn } = require('node:child_process'), { createRequire } = require('node:module')
const path = require('node:path'), fs = require('node:fs'), { pathToFileURL } = require('node:url')
const desktop = path.resolve(__dirname, '..'), req = createRequire(path.join(desktop, 'package.json'))
async function main() {
  if (!process.env.ALPHA_TEST_GENERATED_DIR || !process.env.ALPHA_TEST_EVIDENCE_DIR) throw Error('Run through tools/dev-cache-run.mjs')
  const directory = path.join(process.env.ALPHA_TEST_GENERATED_DIR, 'export-stats')
  const evidence = path.join(process.env.ALPHA_TEST_EVIDENCE_DIR, 'export-stats')
  fs.mkdirSync(directory, { recursive: true }); fs.mkdirSync(evidence, { recursive: true })
  const { build } = await import(pathToFileURL(req.resolve('vite')).href)
  const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default
  await build({ configFile: false, base: './', root: path.join(__dirname, 'fixtures/export-stats'), plugins: [react()],
    build: { outDir: path.join(directory, 'dist'), emptyOutDir: false } })
  const env = { ...process.env, ALPHA_EXPORT_FIXTURE: directory, ALPHA_EXPORT_EVIDENCE: evidence, ALPHA_EXPORT_SCENARIO: 'statistics' }
  delete env.ELECTRON_RUN_AS_NODE
  await new Promise((resolve, reject) => {
    const child = spawn(req('electron'), [path.join(__dirname, 'fixtures/export-dialog/run.cjs')], { env, stdio: 'inherit', windowsHide: true })
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error('statistics fixture failed; inspect evidence')))
  })
}
main().catch(error => { console.error(error); process.exitCode = 1 })
