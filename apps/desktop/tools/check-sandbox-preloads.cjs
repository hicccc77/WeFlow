const fs=require('node:fs'),path=require('node:path')
const ENTRIES=['index.js','diagnostic.js']
function checkSandboxPreloads(directory){
  return ENTRIES.map(name=>{
    const code=fs.readFileSync(path.join(directory,name),'utf8')
    const calls=[...code.matchAll(/\b(?:require|__require)\s*\(\s*([^)]*)\)/g)]
    for(const call of calls)if(!/^["']electron["']\s*$/.test(call[1]))throw Error(`SANDBOX_PRELOAD_EXTERNAL_IMPORT: ${name}`)
    if(/\bimport\s*\(/.test(code))throw Error(`SANDBOX_PRELOAD_DYNAMIC_IMPORT: ${name}`)
    return {name,requires:calls.length,standalone:true}
  })
}
module.exports={checkSandboxPreloads}
if(require.main===module){try{const result=checkSandboxPreloads(path.resolve(process.argv[2]??path.join(__dirname,'../out/preload')));console.log(`Sandbox preload entries verified: ${result.length}`)}catch(error){console.error(error.message);process.exitCode=1}}
