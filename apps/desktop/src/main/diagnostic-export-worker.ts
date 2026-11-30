import { parentPort, workerData } from 'node:worker_threads'
import { readDiagnosticLogs } from './diagnostic-log-reader.ts'
import { exportAnchor,exportRecord, selectDiagnosticContext } from './diagnostic-context.ts'
import { diagnosticStateContext } from './diagnostic-state.ts'

void (async()=>{try{
  const now=Date.now(),anchor=exportAnchor(workerData.anchor,now)
  const {records,coverage}=await readDiagnosticLogs(workerData.directory,now).catch(()=>({records:[] as Awaited<ReturnType<typeof readDiagnosticLogs>>['records'],coverage:{readFiles:0,unreadableFiles:1,skippedFiles:0,truncatedFiles:0,invalidLines:0}}))
  const count=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:0
  const unconfirmedEvents=count(workerData.quality?.unconfirmedEvents),droppedEvents=count(workerData.quality?.droppedEvents)
  const writeFailures=Array.isArray(workerData.quality?.writeFailures)?workerData.quality.writeFailures.slice(0,512):[]
  for(const input of writeFailures){const event=exportRecord(input,now);if(event?.module==='system'&&event.operation==='logging'&&event.stage==='write')records.push(event)}
  const dropReportRecords=records.filter(event=>event.outcome==='dropped'&&count(event.dropped)>0).length
  const selected=selectDiagnosticContext(records,anchor,now)
  const states=diagnosticStateContext(selected.events,[anchor,...(anchor.related??[])],workerData.state,now)
  const incompleteReasons=[...selected.incompleteReasons,...(!workerData.enabled?['logging_disabled']:[]),...(coverage.skippedFiles>0?['log_read_limit']:[]),...(coverage.unreadableFiles>0?['unreadable_log_file']:[]),...(coverage.truncatedFiles>0?['source_truncated']:[]),...(coverage.invalidLines>0?['invalid_log_record']:[]),...(unconfirmedEvents?['log_write_unconfirmed']:[]),...(droppedEvents||dropReportRecords?['recording_drops']:[])]
  if(!states.atExport)incompleteReasons.push('state_snapshot_unavailable')
  if(states.atErrors.some(item=>!item.state))incompleteReasons.push('fault_state_unavailable')
  const incomplete=incompleteReasons.length>0
  const bundle={schema:'alpha.diagnostic-export.v2',createdAt:new Date(now).toISOString(),loggingEnabled:workerData.enabled===true,
    selection:{...selected.window,anchorMatched:selected.anchorMatched},coverage:{...coverage,unconfirmedEvents,droppedEvents,dropReportRecords},incomplete,incompleteReasons,
    note:'包含出错前20分钟及出错后最多60秒的逐步操作、数字错误码和脱敏状态。授权失败详情以加密区域保存，只有开发者本地私钥可以还原；不含授权原文、设备私钥、用户数据密钥或聊天正文。未记录或已轮转的日志无法恢复。',
    states,incidents:selected.incidents,interfaceObservation:selected.interfaceObservation,events:selected.events,omittedIncidents:selected.omittedIncidents}
  parentPort!.postMessage({text:JSON.stringify(bundle,null,2)+'\n',incidents:selected.incidents.length,events:selected.events.length,incomplete})
}catch{parentPort!.postMessage({error:'APP_LOG_EXPORT_READ_FAILED'})}})()
