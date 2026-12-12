import {build} from 'esbuild'
import {resolve} from 'node:path'
await build({
  entryPoints:['main.ts'], platform:'node', target:'node24', format:'esm',
  bundle:true, outfile:'server.mjs', alias:{'@weflow-lite/protocol':resolve('generated/ts')},
  logLevel:'info'
})
