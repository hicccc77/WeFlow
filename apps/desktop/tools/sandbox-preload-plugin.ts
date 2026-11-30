import { build, type Plugin } from 'vite'

/** Build each sandbox preload separately, including on non-TTY CI/watch builds. */
export function sandboxPreloadEntries(entries: Record<string, string>): Plugin {
  const virtual = '\0weflow-lite-sandbox-preloads'
  return {
    name: 'weflow-lite:sandbox-preloads',
    options(options) { return { ...options, input: virtual } },
    resolveId(id) { if (id === virtual) return id },
    async load(id) {
      if (id !== virtual) return
      for (const [name, file] of Object.entries(entries)) {
        const result = await build({
          configFile: false, logLevel: 'warn',
          build: {
            write: false, target: 'node22', minify: false,
            rollupOptions: {
              input: { [name]: file }, external: ['electron'],
              output: { format: 'cjs', entryFileNames: '[name].js', inlineDynamicImports: true }
            }
          }
        })
        if (Array.isArray(result) || !('output' in result)) throw Error('SANDBOX_PRELOAD_BUILD_FAILED')
        for (const output of result.output) {
          if (output.type === 'chunk') {
            for (const moduleId of Object.keys(output.modules)) if (!moduleId.startsWith('\0')) this.addWatchFile(moduleId)
          }
          this.emitFile({ type: 'asset', fileName: output.fileName, source: output.type === 'chunk' ? output.code : output.source })
        }
      }
      return 'export {}'
    },
    generateBundle(_options, bundle) {
      for (const [file, output] of Object.entries(bundle)) {
        if (output.type === 'chunk' && output.facadeModuleId === virtual) delete bundle[file]
      }
    }
  }
}
