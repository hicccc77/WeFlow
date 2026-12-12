import test from 'node:test'
import assert from 'node:assert/strict'
import {listen} from './listen.ts'
import {fail} from './apps/desktop/src/main/integration-policy.ts'
const token = 'wfi_'+'A'.repeat(43)
const grant = {id:crypto.randomUUID(), accountId:'self', name:'test', conversationIds:['group'],
  expiresAt:Date.now()+60000, operations:['messages.list','conversations.list','exports.start']}
const backend = {
  supported:()=>grant.operations,
  async authenticate(value){if(value!==token) fail('UNAUTHORIZED',401); return grant},
  async admit(){return {binding:'test',check(){}}},
  async query(op,account,input,check,identity){
    assert.equal(account,'self')
    assert.equal(identity.credential,token)
    check()
    if(op==='conversations.list') return {items:[{id:'group'},{id:'private'}]}
    return input.cursor ? {items:[{id:'second'}]} : {items:[{id:'first'}],nextCursor:'abc'}
  }
}
test('loopback read API',async t=>{
  const server=await listen(backend,0)
  t.after(()=>server.close())
  const call=(path,body,headers={})=>fetch(server.baseUrl+path,{
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},
    method:body?'POST':'GET',body:JSON.stringify(body)})
  const query=(operation,input={})=>call('/v1/query',{operation,input})
  await t.test('bearer and local origin',async()=>{
    assert.equal((await call('/v1/capabilities',undefined,{Authorization:''})).status,401)
    assert.equal((await call('/v1/capabilities',undefined,{Origin:'https://example.org'})).status,403)
    assert.equal((await call('/v1/capabilities?token=bad')).status,400)
  })
  await t.test('no tasks, exports or MCP',async()=>{
    for(const path of ['/v1/tasks','/mcp']) assert.equal((await call(path,{})).status,404)
    assert.equal((await query('exports.start')).status,409)
    const result=await (await call('/v1/capabilities')).json()
    assert.equal(result.capabilities.length,2)
  })
  await t.test('grant and input boundaries',async()=>{
    assert.equal((await query('contacts.list')).status,403)
    assert.equal((await query('messages.list',{conversationId:'private'})).status,403)
    assert.equal((await query('conversations.list',{limit:201})).status,400)
    assert.deepEqual((await (await query('conversations.list')).json()).data.items,[{id:'group'}])
  })
  await t.test('pagination binds cursor to query',async()=>{
    const msg=(extra={})=>query('messages.list',{conversationId:'group',...extra})
    const {data}=await (await msg()).json()
    assert.equal(data.items[0].id,'first')
    const cursor=data.nextCursor
    assert.equal((await (await msg({cursor})).json()).data.items[0].id,'second')
    assert.equal((await msg({cursor,limit:2})).status,400)
  })
})

test('poller emits only authorized messages as JSONL', {timeout:10000}, async t=>{
  const {spawn}=await import('node:child_process')
  const {once}=await import('node:events')
  const server=await listen(backend,0)
  const child=spawn(process.execPath,['watch.mjs'],{env:{...process.env,WEFLOW_TOKEN:token,WEFLOW_PORT:new URL(server.baseUrl).port}})
  t.after(async()=>{child.kill(); await server.close()})
  const [line]=await once(child.stdout,'data')
  assert.equal(JSON.parse(line).id,'first')
})
