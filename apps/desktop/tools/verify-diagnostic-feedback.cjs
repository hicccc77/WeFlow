const {createRequire}=require('node:module'),{spawn}=require('node:child_process'),path=require('node:path'),{pathToFileURL}=require('node:url'),fs=require('node:fs')
const desktop=path.resolve(__dirname,'..'),req=createRequire(path.join(desktop,'package.json'))
async function main(){
  const generated=process.env.ALPHA_TEST_GENERATED_DIR,evidence=process.env.ALPHA_TEST_EVIDENCE_DIR
  if(!generated||!evidence)throw Error('registered test runner required')
  fs.mkdirSync(path.join(generated,'ui/dist'),{recursive:true})
  const production=process.argv[2]?path.resolve(process.argv[2]):path.join(generated,'production')
  if(!process.argv[2])await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(desktop,'node_modules/electron-vite/bin/electron-vite.js'),'build','--outDir',production],{cwd:desktop,env:process.env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output=''
    child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>output+=chunk)
    child.once('error',reject);child.once('exit',code=>{fs.writeFileSync(path.join(evidence,'production-build.log'),output);code===0?resolve():reject(Error('production build failed; inspect evidence'))})
  })
  const standalone=require('./check-sandbox-preloads.cjs').checkSandboxPreloads(path.join(production,'preload'))
  fs.writeFileSync(path.join(evidence,'sandbox-preloads.json'),JSON.stringify(standalone,null,2))
  const {build}=await import(pathToFileURL(req.resolve('vite')).href),react=(await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default,tailwind=(await import(pathToFileURL(req.resolve('@tailwindcss/vite')).href)).default
  const esbuild=createRequire(path.resolve(desktop,'../../workers/agent/package.json'))('esbuild')
  const alias={'@weflow-lite/protocol':path.resolve(desktop,'../../generated/ts'),'@bufbuild/protobuf/wire':path.resolve(desktop,'../../workers/agent/node_modules/@bufbuild/protobuf/dist/esm/wire/index.js')}
  for(const [name,entry]of [['runtime','tools/fixtures/diagnostic-feedback/runtime.ts']]){
    await esbuild.build({absWorkingDir:desktop,entryPoints:[path.join(desktop,entry)],outfile:path.join(generated,name+'.cjs'),bundle:true,platform:'node',format:'cjs',target:'node22',external:['electron'],alias,tsconfig:path.join(desktop,'tsconfig.node.json'),logLevel:'silent'})
  }
  await build({configFile:false,base:'./',root:path.join(__dirname,'fixtures/diagnostic-feedback'),resolve:{alias:[{find:/.*workspace-context(?:\.tsx)?$/,replacement:path.join(__dirname,'fixtures/diagnostic-feedback/workspace.ts')},{find:'@',replacement:path.join(desktop,'src/renderer/src')}]},plugins:[react(),tailwind()],build:{outDir:path.join(generated,'ui/dist'),emptyOutDir:false}})
  const env={...process.env,ALPHA_FEEDBACK_PRODUCTION_ROOT:production};delete env.ELECTRON_RUN_AS_NODE
  await new Promise((resolve,reject)=>{const child=spawn(req('electron'),[path.join(__dirname,'fixtures/diagnostic-feedback/run.cjs')],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>output+=chunk);child.once('error',reject);child.once('exit',(code,signal)=>{fs.writeFileSync(path.join(evidence,'electron-ui.log'),output);if(code===0){console.log(output.trim());resolve();return}let failure;try{failure=JSON.parse(fs.readFileSync(path.join(evidence,'ui-result.json'),'utf8'))}catch{}reject(Error(`diagnostics feedback fixture failed (exit=${code}, signal=${signal}): ${failure?.stack??failure?.error??output.slice(-4000)}`))})})
  if(JSON.parse(fs.readFileSync(path.join(evidence,'ui-result.json'),'utf8')).ok!==true)throw Error('diagnostics feedback fixture missing successful completion')
}
main().catch(error=>{console.error(error);process.exitCode=1})
