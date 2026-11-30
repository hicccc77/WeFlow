import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
/** A clicked file opens a separate, exclusively-created copy, with its real extension. */
export async function writeAgentAttachmentCopy(name:string,bytes:Uint8Array,directory:string):Promise<string>{
  let safe=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'')
  if(!safe || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe))safe=`_${safe||'attachment.txt'}`
  const folder=join(directory,randomUUID());await mkdir(folder,{recursive:true,mode:0o700})
  const path=join(folder,safe),file=await open(path,'wx',0o600)
  try{await file.writeFile(bytes);await file.sync()}finally{await file.close()}
  return path
}
