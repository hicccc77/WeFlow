import {setTimeout as sleep} from 'node:timers/promises'
import {once} from 'node:events'
const port = Number(process.env.WEFLOW_PORT ?? 17870)
const token = process.env.WEFLOW_TOKEN
if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^wfi_[A-Za-z0-9_-]{43}$/.test(token || '')) {
  console.error('Check WEFLOW_TOKEN and WEFLOW_PORT')
  process.exit(1)
}
async function* pages(operation,input) {
  let cursor
  do {
    await sleep(650)
    const res = await fetch('http://127.0.0.1:'+port+'/v1/query',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({operation,input:{...input,limit:100,cursor}})
    })
    if (!res.ok) {
      if ([401,403].includes(res.status)) {
        console.error('Check application grant. HTTP',res.status)
        process.exit(1)
      }
      throw Error('HTTP '+res.status)
    }
    const {data}=await res.json()
    yield* data.items
    cursor=data.nextCursor
  } while(cursor)
}
let since=Date.now()-30000
const seen=new Map()
for (;;) {
  const endTimeUnixMs=Date.now()
  try {
    for await (const chat of pages('conversations.list',{})) {
      for await (const msg of pages('messages.list',{conversationId:chat.id,startTimeUnixMs:since,endTimeUnixMs})) {
        const key=JSON.stringify([chat.id,msg.id])
        if (seen.has(key)) continue
        if (!process.stdout.write(JSON.stringify(msg)+'\n')) await once(process.stdout,'drain')
        seen.set(key,Number(msg.sentAtUnixMs))
      }
    }
    since=endTimeUnixMs-30000
    for(const [key,ts] of seen) if(ts<since) seen.delete(key)
  } catch (error) {
    console.error('Polling failed, retrying in 5s', /^HTTP \d+$/.test(error.message)?error.message:'')
    await sleep(5000)
  }
  await sleep(2000)
}
