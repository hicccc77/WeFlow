import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import desktopPackage from './package.json'
import { sandboxPreloadEntries } from './tools/sandbox-preload-plugin'

const root = resolve(__dirname, '../..')
// Generated contracts live above the desktop package; resolve their runtime from
// this package's declared dependency instead of relying on a hoisted root install.
const protocolAliases = {
  '@weflow-lite/protocol': resolve(root, 'generated/ts'),
  '@bufbuild/protobuf': resolve(__dirname, 'node_modules/@bufbuild/protobuf/dist/esm')
}
const preloadEntries = {
  index: resolve(__dirname, 'src/preload/index.ts'),
  diagnostic: resolve(__dirname, 'src/preload/diagnostic.ts')
}

export default defineConfig({
  main: {
    build: { rollupOptions: { input: {
      index: resolve(__dirname, 'src/main/index.ts'),
      'agent-document-worker': resolve(__dirname, 'src/main/agent-document-worker.ts'),
      'agent-history-events-worker': resolve(__dirname, 'src/main/agent-history-events-worker.ts'),
      'diagnostic-export-worker': resolve(__dirname, 'src/main/diagnostic-export-worker.ts')
    } } },
    define: {
      __WEFLOW_LITE_VERSION__: JSON.stringify(desktopPackage.version)
    },
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: protocolAliases
    }
  },
  preload: {
    resolve: { alias: protocolAliases },
    plugins: [sandboxPreloadEntries(preloadEntries)],
    build: {
      // Sandboxed preloads cannot require shared local chunks or dependencies.
      externalizeDeps: false,
      rollupOptions: {
        input: preloadEntries
      }
    }
  },
  renderer: {
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        ...protocolAliases,
        '@': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react({}), tailwindcss()],
    build: {
      emptyOutDir: true,
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') }
      }
    }
  }
})
