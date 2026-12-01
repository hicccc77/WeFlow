import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { exportRecord, type DiagnosticRecord } from './diagnostic-context.ts'

export async function readDiagnosticLogs(directory:string,now:number){
  const records:DiagnosticRecord[]=[],coverage={readFiles:0,unreadableFiles:0,skippedFiles:0,truncatedFiles:0,invalidLines:0}
  const folder=await lstat(directory).catch(()=>null)
  if(!folder)return {records,coverage}
  if(!folder.isDirectory()||folder.isSymbolicLink())throw Error('APP_LOG_EXPORT_READ_FAILED')
  const names=(await readdir(directory)).filter(name=>/^(?:weflow-lite|alpha)-diagnostics(?:-worker-\d+|-crash-\d+-[a-f0-9-]{36})?\.jsonl(?:\.(?:[1-9]|[12]\d|3[01]))?$/.test(name))
  const files=(await Promise.all(names.map(async name=>({path:join(directory,name),metadata:await lstat(join(directory,name)).catch(()=>null)}))))
    .sort((a,b)=>(b.metadata?.mtimeMs??0)-(a.metadata?.mtimeMs??0))
  let readBytes=0,lines=0
  const seen=new Set<string>()
  for(const item of files){
    if(coverage.readFiles>=48||readBytes>=512*1024*1024||lines>=1_000_000){coverage.skippedFiles++;continue}
    const before=item.metadata
    if(!before?.isFile()||before.isSymbolicLink()||before.nlink!==1){coverage.unreadableFiles++;continue}
    const handle=await open(item.path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)).catch(()=>null)
    if(!handle){coverage.unreadableFiles++;continue}
    try{
      const current=await handle.stat()
      if(!current.isFile()||current.dev!==before.dev||current.ino!==before.ino||current.nlink!==1){coverage.unreadableFiles++;continue}
      const size=Math.min(current.size,32*1024*1024,512*1024*1024-readBytes),offset=current.size-size
      const buffer=Buffer.alloc(size),result=await handle.read(buffer,0,size,offset)
      readBytes+=result.bytesRead;coverage.readFiles++
      if(offset>0)coverage.truncatedFiles++
      let text=buffer.subarray(0,result.bytesRead).toString('utf8')
      if(offset>0){const end=text.indexOf('\n');text=end<0?'':text.slice(end+1)}
      const last=text.lastIndexOf('\n')
      if(last<text.length-1&&offset===0)coverage.truncatedFiles++
      text=last<0?'':text.slice(0,last)
      for(const line of text.split('\n')){
        if(!line)continue
        if(++lines>1_000_000){coverage.truncatedFiles++;break}
        // A bounded account/component snapshot is larger than a native stderr event.
        if(line.length>64*1024){coverage.invalidLines++;continue}
        try{
          const record=exportRecord(JSON.parse(line),now)
          if(!record)continue
          const key=JSON.stringify(record)
          if(!seen.has(key)){seen.add(key);records.push(record)}
        }catch{coverage.invalidLines++}
      }
    }catch{coverage.unreadableFiles++}finally{await handle.close().catch(()=>undefined)}
  }
  return {records,coverage}
}
