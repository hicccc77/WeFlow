const {app,BrowserWindow,session,ipcMain,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const generated=process.env.ALPHA_TEST_GENERATED_DIR,evidence=process.env.ALPHA_TEST_EVIDENCE_DIR
const production=process.env.ALPHA_FEEDBACK_PRODUCTION_ROOT
const {AppLog,installDiagnosticPreload,registerRendererDiagnostics,registerDiagnosticExportIpc,diagnosticSaveOptions,DIAGNOSTIC_FEEDBACK_URL,diagnosticNumber,MessageMediaRenewal,fixtureRecord,fixtureSticker,mediaToken}=require(path.join(generated,'runtime.cjs'))
app.setPath('userData',path.join(generated,'profile'));app.disableHardwareAcceleration()
app.on('window-all-closed',()=>{})
let window,done=false,choice='save',feedbackFailure=false
const dialogs=[],opened=[],revealed=[],selectedDirectory=path.join(generated,'user-selected-folder'),selected=path.join(selectedDirectory,'my-chosen-report.json')
function finish(result){if(done)return;done=true;fs.writeFileSync(path.join(evidence,'ui-result.json'),JSON.stringify({...result,hidden:!window?.isVisible(),dialogs,opened,revealed},null,2));console.log(JSON.stringify(result));app.exit(result.ok?0:1)}
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest((request,callback)=>callback({cancel:!request.url.startsWith('file:')&&!request.url.startsWith('data:image/')&&request.url!=='about:blank'}))
  fs.mkdirSync(selectedDirectory,{recursive:true})
  const now=Date.now();let clock=now-9000
  const log=new AppLog(path.join(generated,'logs'),path.join(generated,'log-settings.json'),{banner:'WeFlow-Lite 1.2.1 fixture',now:()=>new Date(clock)})
  await log.load()
  log.record({module:'engine',operation:'list_moments',outcome:'started',requestId:10})
  clock=now-3000;log.record({module:'engine',operation:'list_moments',outcome:'failed',code:'ENGINE_REQUEST_TIMEOUT',requestId:10,durationMs:6000})
  clock=now-2000;log.record({module:'data',operation:'cdn_media_transfer',outcome:'failed',code:'NATIVE_CDN_MEDIA_FAILED',requestId:11,payload:'fictional-private-payload'})
  clock=now-1000;log.record({module:'data',operation:'list_contacts',outcome:'failed',code:'NATIVE_QUERY_SOURCE_UNAVAILABLE',requestId:12})
  clock=now
  await log.flush()
  registerRendererDiagnostics(ipcMain,event=>event.sender===window?.webContents&&event.senderFrame===window?.webContents.mainFrame,event=>log.record(event))
  dialog.showSaveDialog=async(parent,options)=>{
    assert.equal(parent,window);dialogs.push(options)
    if(choice==='cancel')return {canceled:true,filePath:undefined}
    return {canceled:false,filePath:choice==='fail'?path.join(generated,'missing-parent','report.json'):selected}
  }
  registerDiagnosticExportIpc({ipc:ipcMain,log,workerPath:path.join(production,'main/diagnostic-export-worker.js'),
    allowed:event=>event.sender===window?.webContents&&event.senderFrame===window?.webContents.mainFrame,
    choose:async(event,fileName)=>{const result=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),diagnosticSaveOptions(fileName));return result.canceled?null:result.filePath},
    reveal:file=>revealed.push(file),openExternal:async uri=>{if(feedbackFailure)throw Error('fixture browser unavailable');opened.push(uri)}
  })
  app.on('browser-window-created',(_event,created)=>installDiagnosticPreload(created.webContents.session,path.join(production,'preload/diagnostic.js')))
  const preferences={nodeIntegration:false,contextIsolation:true,sandbox:true,offscreen:true,backgroundThrottling:false}
  window=new BrowserWindow({show:false,width:900,height:880,webPreferences:{...preferences,preload:path.join(production,'preload/index.js')}})
  const renewalCase=process.env.ALPHA_MEDIA_RENEWAL_UI_ONLY==='1'
  const renewalReads=[],renewalLocates=[],renewalConsole=[],favoriteShows=[],favoriteResolves=[]
  let favoritePages=0,favoriteSaves=0
  if(renewalCase){
    window.webContents.on('console-message',(_event,...args)=>renewalConsole.push(String(args[1]??_event.message??'').slice(0,1600)))
    const registry=new MessageMediaRenewal(),sender=window.webContents.id
    registry.observe(sender,'fixture-account',[fixtureRecord()],0)
    window.webContents.setWindowOpenHandler(()=>({action:'allow',overrideBrowserWindowOptions:{show:false,frame:false,width:900,height:880,webPreferences:preferences}}))
    ipcMain.handle('weflow-lite:window-chrome:state',()=>({maximized:false,fullScreen:false,pinned:false}))
    ipcMain.handle('weflow-lite:favorites:page',(_event,account)=>{
      assert.equal(account,'fixture-account');favoritePages++
      const prefix=favoritePages===1?'old':favoritePages===2?'new':'latest'
      return {items:[{id:'fixture-favorite',type:2,updatedAtUnixMs:'1000',title:'虚构收藏',description:'',sourceId:'',fromUsername:'',contentXml:'',sourceTable:'',fields:[],
        media:[{itemIndex:0,role:'thumbnail',token:prefix+'-thumb'},{itemIndex:0,role:'full',token:prefix+'-full'},{itemIndex:0,role:'file',token:prefix+'-file'}]}],typeCounts:[],total:1,tags:[],hasMore:false}
    })
    ipcMain.handle('weflow-lite:favorites:media',(_event,account,token)=>{
      assert.equal(account,'fixture-account');favoriteResolves.push(token)
      if(token==='old-full'||token==='new-file')return {status:'expired'}
      if(token==='latest-file')return {status:'ready',opaqueId:'c'.repeat(64),mimeType:'text/plain'}
      assert.ok(['old-thumb','new-thumb','new-full','latest-thumb','latest-full'].includes(token))
      return {status:'ready',opaqueId:(token==='new-full'?'b':'a').repeat(64),mimeType:'image/png'}
    })
    ipcMain.handle('weflow-lite:media:show-image-viewer',(_event,account,id,view)=>{assert.equal(account,'fixture-account');favoriteShows.push({id,view});return true})
    ipcMain.handle('weflow-lite:media:save-attachment',(_event,account,id)=>{assert.equal(account,'fixture-account');assert.equal(id,'c'.repeat(64));favoriteSaves++;return {saved:true,fileName:'虚构文件.txt'}})
    ipcMain.handle('weflow-lite:media:read-image',(_event,account,id)=>{
      assert.equal(account,'fixture-account');assert.equal(id,'a'.repeat(64))
      return {mimeType:'image/png',dataBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='}
    })
    ipcMain.handle('weflow-lite:messages:resolve-media',async(event,account,token,options={})=>{
      assert.equal(event.sender,window.webContents);assert.equal(account,'fixture-account')
      const result=await registry.resolve(sender,account,token,options,0,{
        check:async()=>{if(window.isDestroyed())throw Error('IMAGE_CACHE_NOT_AUTHORIZED')},
        read:async(current,value)=>{
          renewalReads.push({token:current,offset:value.recordOffset??0})
          if(current===mediaToken(1)||current===mediaToken(11))throw Error('MESSAGE_MEDIA_TOKEN_EXPIRED')
          if(current===mediaToken(2))return {status:'ready',message:fixtureRecord(true,value.recordOffset??0)}
          assert.equal(current,mediaToken(12))
          return {status:'ready',message:{...fixtureSticker(true),refs:[{kind:'image',id:'a'.repeat(64),uri:`alpha-media://sha256/${'a'.repeat(64)}`,mimeType:'image/png'}]}}
        },
        page:async()=>{throw Error('unexpected fixture history scan')},
        locate:async(chat,serverId)=>{
          assert.equal(chat,'fixture-chat');assert.equal(serverId,'1');renewalLocates.push(serverId)
          // Register a concurrent response during the very first recovery.
          registry.observe(sender,account,[fixtureRecord()],0)
          await new Promise(resolve=>setTimeout(resolve,20))
          return {message:fixtureRecord(true)}
        }
      })
      if(result.status==='ready')registry.observe(sender,account,[result.message],0)
      return result
    })
  }
  const preloadErrors=[];window.webContents.on('preload-error',(_event,_file,error)=>preloadErrors.push(error.message))
  await window.loadFile(path.join(generated,'ui/dist/index.html'),renewalCase?{hash:'media-renewal'}:undefined)
  const js=async code=>{try{return await window.webContents.executeJavaScript(code)}catch(error){throw Error(String(error)+'; expression='+code.slice(0,250)+'; console='+JSON.stringify(renewalConsole.slice(-2)))}}
  const wait=async code=>{for(let i=0;i<300;i++){if(await js(code))return;await new Promise(resolve=>setTimeout(resolve,10))}
    let detail='';if(renewalCase)try{detail=JSON.stringify({ui:await js('({child:!!window.renewalChild,closed:window.renewalChild?.closed,alerts:window.renewalAlerts,parent:document.body.textContent.slice(-800),body:(window.renewalChild?.document.body.textContent??"").slice(-1600)})'),reads:renewalReads,locates:renewalLocates,console:renewalConsole.slice(-5)})}catch{}
    throw Error('fixture condition timeout: '+code+' '+detail)}
  assert.equal(await js('typeof window.weflowLite.activation.status'), 'function')
  assert.equal(await js('typeof window.weflowLiteDiagnostics.exportRecentDiagnostics'), 'function')
  assert.deepEqual(preloadErrors,[])
  if(renewalCase){
    await wait('Boolean(document.querySelector(".message-record-trigger"))')
    await js('document.querySelector(".message-record-trigger").click()')
    await wait('window.renewalChild?.document.querySelectorAll(".record-thread>li").length===20&&!window.renewalChild.document.querySelector(".message-record-controls [role=status]")')
    await wait('[...window.renewalChild.document.querySelectorAll("img.message-sticker-image")].some(image=>image.complete&&image.naturalWidth>0)')
    assert.deepEqual(await js('window.renewalAlerts'),[],'first click must not flash a recoverable record failure')
    assert.equal(await js('window.renewalPanels'),0)
    for(const count of [40,45]){
      await js('window.renewalChild.document.querySelector(".message-record-controls button").click()')
      await wait(`window.renewalChild.document.querySelectorAll('.record-thread>li').length===${count}&&!window.renewalChild.document.querySelector('.message-record-controls [role=status]')`)
    }
    assert.deepEqual(await js('window.renewalAlerts'),[])
    assert.equal(await js('window.renewalPanels'),0)
    assert.equal(renewalReads.filter(read=>read.token===mediaToken(1)).length,1,'subsequent pages must reuse the recovered parent')
    assert.deepEqual(renewalReads.filter(read=>read.token===mediaToken(2)).map(read=>read.offset),[0,20,40])
    const popups=BrowserWindow.getAllWindows().filter(child=>child!==window)
    assert.ok(popups.length>0&&popups.every(child=>!child.isVisible()))
    await js('window.deactivateRenewal();undefined')
    await wait('!window.renewalChild||window.renewalChild.closed')
    await js('window.mountFavoriteRenewal();undefined')
    await wait('Boolean(document.querySelector(".favorite-media-item button img"))')
    await js('document.querySelector(".favorite-media-item button").click()')
    for(let index=0;index<300&&!favoriteShows.some(show=>show.id==='b'.repeat(64));index++)await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(favoritePages,2,'the expired full picture must refresh its feed exactly once')
    assert.deepEqual(favoriteResolves.filter(token=>token.endsWith('full')),['old-full','new-full'])
    assert.deepEqual(favoriteShows.map(show=>show.id),['a'.repeat(64),'b'.repeat(64)])
    assert.equal(favoriteShows[0].view.session,favoriteShows[1].view.session)
    assert.equal(favoriteShows[1].view.open,false)
    await js('document.querySelector(".favorite-file-footer button").click()')
    await wait('document.querySelector(".favorite-file-footer").textContent.includes("已保存")')
    assert.equal(favoriteSaves,1)
    assert.equal(favoritePages,3)
    assert.deepEqual(favoriteResolves.filter(token=>token.endsWith('file')),['new-file','latest-file'])
    finish({ok:true,sandbox:true,checks:['single-open-expired-record-recovers','concurrent-source-observation','embedded-sticker-first-load','continuation-20-40-45','no-error-flash-or-report','inactive-closes-record','favorite-full-image-continues-after-refresh','favorite-file-save-continues-once-after-refresh'],reads:renewalReads.length,locates:renewalLocates.length})
    return
  }
  if(process.env.ALPHA_FEEDBACK_PREVIEW_ONLY==='1'){
    await wait('typeof window.setPreviewError==="function"')
    await js('window.showErrors(false);window.setPreviewError("MESSAGE_MEDIA_TOKEN_EXPIRED");undefined')
    await wait('document.querySelector("#preview-failure button")&&!document.querySelector(".diagnostic-feedback-region")')
    await new Promise(resolve=>setTimeout(resolve,80))
    assert.equal(await js('document.querySelectorAll(".diagnostic-feedback-region").length'),0)
    await js('document.querySelector("#preview-failure button").click()')
    await wait('Boolean(document.querySelector(".diagnostic-feedback-codes code"))')
    assert.equal(await js('document.querySelector(".diagnostic-feedback-codes code").textContent'),diagnosticNumber('MESSAGE_MEDIA_TOKEN_EXPIRED'))
    assert.equal(await js('document.querySelector(".diagnostic-feedback-region").textContent.includes("此问题未提供错误码")'),false)
    await js('document.querySelector(".diagnostic-feedback-close").click()')
    await wait('!document.querySelector(".diagnostic-feedback-region")')
    await js('window.setPreviewError("MESSAGE_SOURCE_EXPIRED");undefined')
    await wait('Boolean(document.querySelector("#preview-failure button"))')
    assert.equal(await js('document.querySelectorAll(".diagnostic-feedback-region").length'),0)
    await js('window.setPreviewError("LOCAL_NOTICE");undefined')
    await wait('Boolean(document.querySelector("#preview-failure button"))')
    assert.equal(await js('document.querySelectorAll(".diagnostic-feedback-region").length'),0)
    await js('window.setPreviewError("IMAGE_CACHE_NOT_AUTHORIZED");undefined')
    await wait('Boolean(document.querySelector(".diagnostic-feedback-codes code"))')
    assert.equal(await js('document.querySelector(".diagnostic-feedback-codes code").textContent'),diagnosticNumber('IMAGE_CACHE_NOT_AUTHORIZED'))
    await js('window.setPreviewError("");undefined')
    await wait('!document.querySelector(".diagnostic-feedback-region")')
    await log.flush()
    const records=fs.readdirSync(log.directory).filter(name=>name.endsWith('.jsonl')).map(name=>fs.readFileSync(path.join(log.directory,name),'utf8')).join('\n')
    assert.ok(records.includes(diagnosticNumber('MESSAGE_MEDIA_TOKEN_EXPIRED')), 'local recovery still records the incident')
    finish({ok:true,sandbox:true,checks:['expiry-no-automatic-panel','manual-report-keeps-code','close-report','new-expiry-stays-local','no-code-notice-stays-local','authorization-error-still-reported','local-incident-logged']})
    return
  }
  await wait('document.querySelectorAll(".diagnostic-feedback-region").length===1&&document.querySelectorAll(".diagnostic-feedback-codes code").length===4')
  assert.equal(await js('document.querySelectorAll(".diagnostic-feedback-export").length'),1)
  assert.equal(await js('document.querySelectorAll(".error-log-export-button").length'),0)
  assert.equal(await js('document.querySelectorAll("#moments button,#cdn .diagnostic-feedback-export,#settings button.diagnostic-feedback-export").length'),0)
  const text=await js('document.querySelector(".diagnostic-feedback-region").textContent')
  for(const code of ['ENGINE_REQUEST_TIMEOUT','NATIVE_CDN_MEDIA_FAILED','CDN_MEDIA_CAUSE_UNAVAILABLE','NATIVE_QUERY_SOURCE_UNAVAILABLE'])assert.ok(text.includes(code))
  assert.ok(text.includes('请先导出日志，再到 GitHub 提交错误报告。'))
  // Real pointer capture moves only the header; actions remain clickable.
  const rect=()=>js('(()=>{const r=document.querySelector(".diagnostic-feedback-region").getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom}})()')
  const dragPanel=async(x,y)=>{
    const handle=await js('(()=>{const r=document.querySelector(".diagnostic-feedback-drag").getBoundingClientRect();return {x:Math.round(r.x+40),y:Math.round(r.y+12)}})()')
    window.webContents.sendInputEvent({type:'mouseMove',...handle})
    window.webContents.sendInputEvent({type:'mouseDown',...handle,button:'left',clickCount:1})
    window.webContents.sendInputEvent({type:'mouseMove',x,y})
    window.webContents.sendInputEvent({type:'mouseUp',x,y,button:'left',clickCount:1})
    await new Promise(resolve=>setTimeout(resolve,30))
  }
  const original=await rect();await dragPanel(30,30)
  const moved=await rect();assert.ok(moved.x<original.x-80&&moved.y<original.y-80)
  fs.writeFileSync(path.join(evidence,'feedback-dragged.png'),(await window.webContents.capturePage()).toPNG())
  await dragPanel(10000,10000);const bounded=await rect();assert.ok(bounded.x>=8&&bounded.y>=8&&bounded.right<=892&&bounded.bottom<=872)
  window.setSize(380,580);await new Promise(resolve=>setTimeout(resolve,60))
  const resized=await rect();assert.ok(resized.right<=372&&resized.bottom<=572)
  window.setSize(900,880);await new Promise(resolve=>setTimeout(resolve,50))
  await js('document.querySelector(".diagnostic-feedback-drag").dispatchEvent(new KeyboardEvent("keydown",{key:"Home",bubbles:true}))')
  await new Promise(resolve=>setTimeout(resolve,30));const reset=await rect();assert.ok(Math.abs(reset.right-880)<1&&Math.abs(reset.bottom-860)<1)
  await js('document.querySelector(".diagnostic-feedback-export").click();document.querySelector(".diagnostic-feedback-export").click()')
  await wait('document.querySelector(".diagnostic-feedback-status")?.textContent.includes("日志已保存")')
  assert.equal(dialogs.length,1);assert.equal(dialogs[0].title,'导出近期日志');assert.ok(dialogs[0].defaultPath.endsWith('.json'))
  assert.equal(revealed[0],selected);assert.ok(fs.existsSync(selected))
  const exported=fs.readFileSync(selected,'utf8'),bundle=JSON.parse(exported)
  assert.equal(bundle.incidents.length,7);assert.equal(new Set(bundle.incidents.map(i=>i.code)).size,4)
  assert.ok(bundle.incidents.some(i=>i.code==='CDN_MEDIA_CAUSE_UNAVAILABLE'&&i.operation==='interface_failure'))
  assert.ok(bundle.events.some(e=>e.operation==='interface_failure'))
  assert.doesNotMatch(exported,/fictional-private-payload|user-selected-folder/)
  assert.equal(fs.readdirSync(selectedDirectory).length,1)
  await js('document.querySelector(".diagnostic-feedback-link").click()')
  await wait(`Boolean(document.querySelector('.diagnostic-feedback-link'))`)
  for(let i=0;i<100&&!opened.length;i++)await new Promise(resolve=>setTimeout(resolve,10))
  assert.deepEqual(opened,[DIAGNOSTIC_FEEDBACK_URL]);assert.equal(new URL(opened[0]).search,'')
  choice='cancel'
  await js('document.querySelector(".diagnostic-feedback-export").click()')
  await wait('document.querySelector(".diagnostic-feedback-status")?.textContent.includes("已取消导出")')
  assert.equal(fs.readFileSync(selected,'utf8'),exported);assert.equal(revealed.length,1)
  choice='fail'
  await js('document.querySelector(".diagnostic-feedback-export").click()')
  await wait('document.querySelector(".diagnostic-feedback-status.is-error")?.textContent.includes("日志未能导出")')
  assert.equal(await js('document.querySelector(".diagnostic-feedback-status.is-error").textContent.includes("missing-parent")'),false)
  assert.equal(revealed.length,1)
  choice='save'
  await js('document.querySelector(".diagnostic-feedback-export").click()')
  await wait('document.querySelector(".diagnostic-feedback-status")?.textContent.includes("日志已保存")')
  feedbackFailure=true
  await js('document.querySelector(".diagnostic-feedback-link").click()')
  await wait('document.querySelector(".diagnostic-feedback-body").textContent.includes("未能打开问题反馈页面")')
  assert.ok(await js(`document.querySelector(".diagnostic-feedback-body").textContent.includes(${JSON.stringify(DIAGNOSTIC_FEEDBACK_URL)})`))
  feedbackFailure=false
  await js('document.querySelector(".diagnostic-feedback-link").click()')
  await wait('!document.querySelector(".diagnostic-feedback-body").textContent.includes("未能打开问题反馈页面")')
  await js('document.querySelector(".diagnostic-feedback-toggle").click()')
  assert.equal(await js('document.querySelectorAll(".diagnostic-feedback-region").length'),1)
  await js('document.querySelector(".diagnostic-feedback-toggle").click()')
  await wait('document.querySelectorAll(".diagnostic-feedback-export").length===1')
  await js('window.mountViewer({text:"虚构保存失败",tone:"error",key:1},false);undefined')
  await wait('document.querySelectorAll("#viewer-fixture [data-diagnostic-issue]").length===2')
  await new Promise(resolve=>setTimeout(resolve,2700))
  assert.equal(await js('document.querySelectorAll(".diagnostic-feedback-region").length'),1)
  await js('window.mountViewer(undefined,true);undefined')
  await wait('document.querySelectorAll("#viewer-fixture [data-diagnostic-issue]").length===0')
  await js('window.unmountViewer();undefined')
  await js('document.querySelector(".diagnostic-feedback-export").click()')
  await wait('document.querySelector(".diagnostic-feedback-status")?.textContent.includes("日志已保存，请在错误报告中上传此文件")')
  await js(`window.setCdnStatus({jobId:'fictional',state:'completed',found:79,completed:4,alreadyLocal:13,unavailable:70,failed:75,bytesDone:1024,bytesTotal:1024,errorCode:'',failures:[],issueCounts:[{kind:'original_image',errorCode:'NATIVE_CDN_MEDIA_INTEGRITY_FAILED',count:75},{kind:'file',errorCode:'NATIVE_CDN_MEDIA_DOWNLOAD_INFO_MISSING',count:70}]})`)
  await wait('document.querySelector("#cdn .cdn-fill-needs-attention").textContent.includes("145")')
  await js('document.querySelector("#cdn .cdn-fill-detail-toggle").click()')
  await wait('document.querySelector("#cdn .cdn-fill-details")?.textContent.includes("无法索引下载链接")')
  const causes=await js('document.querySelector("#cdn .cdn-fill-details").textContent')
  assert.ok(causes.includes('可下载，解析或校验失败 · 75 项'));assert.ok(causes.includes('无法索引下载链接 · 70 项'))
  await wait('!document.querySelector(".diagnostic-feedback-region").textContent.includes("此问题未提供错误码")')
  await js(`window.setCdnStatus({jobId:'fictional',state:'completed',found:1,completed:0,alreadyLocal:0,unavailable:0,failed:1,bytesDone:0,bytesTotal:0,errorCode:'',failures:[],issueCounts:[{kind:'original_image',errorCode:'CDN_SERVER_REJECTED_N5103059',count:1}]})`)
  await wait('document.querySelector("#cdn .cdn-fill-details").textContent.includes("清理状态未确认")')
  await js(`window.setCdnStatus({jobId:'fictional',state:'completed',found:1,completed:0,alreadyLocal:0,unavailable:0,failed:1,bytesDone:0,bytesTotal:0,errorCode:'',failures:[],issueCounts:[{kind:'original_image',errorCode:'CDN_REMOTE_MEDIA_GONE',count:1}]})`)
  await wait('document.querySelector("#cdn .cdn-fill-details").textContent.includes("云端已失效或清理")')
  if(process.env.ALPHA_CDN_REPLAY_STATUS_FILE){
    const input=JSON.parse(fs.readFileSync(process.env.ALPHA_CDN_REPLAY_STATUS_FILE,'utf8'))
    // Replay counts and closed causes only; never load account/message locators.
    const sample={jobId:'fictional-replay',state:input.state,errorCode:input.errorCode??'',failures:[],issueCounts:input.issueCounts.map(row=>({kind:row.kind,errorCode:row.errorCode,count:row.count}))}
    for(const field of ['found','completed','alreadyLocal','unavailable','failed','bytesDone','bytesTotal']){assert.ok(Number.isSafeInteger(input[field])&&input[field]>=0);sample[field]=input[field]}
    assert.ok(['completed','failed','canceled'].includes(sample.state))
    for(const row of sample.issueCounts){assert.ok(['original_image','video','file','live_clip'].includes(row.kind));assert.match(row.errorCode,/^[A-Z][A-Z0-9_]{1,95}$/);assert.ok(Number.isSafeInteger(row.count)&&row.count>0)}
    await js(`window.setCdnStatus(${JSON.stringify(sample)})`)
    await wait('document.querySelector("#cdn .cdn-fill-details")!=null')
    const text=await js('document.querySelector("#cdn .cdn-fill-details").textContent')
    for(const row of sample.issueCounts)assert.ok(text.includes(row.errorCode))
    assert.equal(await js('document.querySelector(".diagnostic-feedback-region").textContent.includes("此问题未提供错误码")'),false)
    fs.writeFileSync(path.join(evidence,'cdn-replay.png'),(await window.webContents.capturePage()).toPNG())
    fs.writeFileSync(path.join(evidence,'cdn-replay.json'),JSON.stringify(sample,null,2))
  }
  const layouts=[]
  for(const theme of ['light','dark'])for(const width of [900,380]){
    window.setContentSize(width,880)
    await js(`document.documentElement.classList.toggle('dark',${theme==='dark'});document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.style.colorScheme=${JSON.stringify(theme)}`)
    await new Promise(resolve=>setTimeout(resolve,90))
    const layout=await js('({width:innerWidth,scroll:document.documentElement.scrollWidth,panels:document.querySelectorAll(".diagnostic-feedback-region").length,buttons:[...document.querySelectorAll(".diagnostic-feedback-export,.diagnostic-feedback-link")].map(node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}})})')
    assert.equal(layout.panels,1);assert.equal(layout.buttons.length,2);assert.ok(layout.scroll<=layout.width+1);assert.ok(layout.buttons.every(rect=>rect.x>=0&&rect.right<=layout.width+1&&rect.height>=32&&rect.bottom<=880))
    layouts.push({theme,...layout});fs.writeFileSync(path.join(evidence,`ui-${theme}-${width}.png`),(await window.webContents.capturePage()).toPNG())
  }
  await js('window.showErrors(false);undefined')
  await wait('document.querySelectorAll(".diagnostic-feedback-region").length===0')
  // Execute every shipped preload in the real sandbox, including the minimal recovery bridge.
  for(const entry of ['image-viewer','notification']){
    const probe=new BrowserWindow({show:false,webPreferences:{...preferences,preload:path.join(production,`preload/${entry}.js`)}}),errors=[]
    probe.webContents.on('preload-error',(_event,_file,error)=>errors.push(error.message))
    await probe.loadFile(path.join(generated,'ui/dist/index.html'));assert.deepEqual(errors,[],entry);probe.destroy()
  }
  // The complete production renderer reaches its legitimate inactive screen, without granting business access.
  ipcMain.handle('weflow-lite:application-activation:status',()=>({active:false,deviceCode:'ALPHA-FICTIONAL-DEVICE',expiresAtMs:null,licenseId:null,errorCode:null}))
  ipcMain.handle('weflow-lite:window:main-page-active',()=>undefined);ipcMain.handle('weflow-lite:window:renderer-ready',()=>undefined);ipcMain.handle('weflow-lite:window:report-appearance',()=>undefined)
  const full=new BrowserWindow({show:false,webPreferences:{...preferences,preload:path.join(production,'preload/index.js')}})
  await full.loadFile(path.join(production,'renderer/index.html'))
  for(let i=0;i<300;i++){if(await full.webContents.executeJavaScript('Boolean(document.querySelector("[data-surface=activation] .activation-screen"))'))break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.equal(await full.webContents.executeJavaScript('Boolean(document.querySelector("[data-surface=activation] .activation-screen"))&&!document.querySelector(".application-error")'),true)
  fs.writeFileSync(path.join(evidence,'production-renderer.png'),(await full.webContents.capturePage()).toPNG());full.destroy()
  // A throwing rich preload must leave the real recovery page's two actions usable.
  window.destroy();fs.writeFileSync(path.join(generated,'broken-preload.cjs'),'throw Error("fictional preload failure")')
  window=new BrowserWindow({show:false,width:900,height:880,webPreferences:{...preferences,preload:path.join(generated,'broken-preload.cjs')}})
  await window.loadFile(path.join(production,'renderer/index.html'))
  await wait('Boolean(document.querySelector(".application-error"))&&document.querySelectorAll(".diagnostic-feedback-export").length===1')
  assert.equal(await js('typeof window.weflowLite'), 'undefined')
  assert.equal(await js('typeof window.weflowLiteDiagnostics.exportRecentDiagnostics'), 'function')
  assert.ok(await js('document.querySelector(".diagnostic-feedback-codes").textContent.includes("APP_BRIDGE_UNAVAILABLE")'))
  await js('document.querySelector(".diagnostic-feedback-export").click()')
  await wait('document.querySelector(".diagnostic-feedback-status")?.textContent.includes("日志已保存")')
  const oldOpened=opened.length;await js('document.querySelector(".diagnostic-feedback-link").click()')
  for(let i=0;i<100&&opened.length===oldOpened;i++)await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(opened.length,oldOpened+1)
  fs.writeFileSync(path.join(evidence,'production-recovery.png'),(await window.webContents.capturePage()).toPNG())
  finish({ok:true,sandbox:true,production,layouts,drag:{original,moved,bounded,resized,reset},incidents:bundle.incidents.length,selectedByUser:selected,checks:['drag-pointer-capture','drag-bounds-resize-home','cdn-complete-cause-counts','cdn-removal-needs-explicit-evidence','single-center','visible-codes','production-preload-IPC-worker-write','all-four-sandbox-preloads','full-production-renderer','broken-preload-recovery-export-and-mail','chosen-location','double-click','fixed-mailto','cancel','save-failure','mail-failure','collapse','viewer-signals','four-layouts','cleared-errors']})
}).catch(error=>finish({ok:false,error:String(error),stack:error.stack}))
setTimeout(()=>finish({ok:false,error:'fixture watchdog'}),45000)
