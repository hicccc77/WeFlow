import type {AgentReplyStats,AgentUsageBucket} from '../shared/agent-chat.ts'

export const MAX_TASK_SEGMENTS=65 // current Run plus Gateway's maximum 64 predecessors
export interface TaskStatSegment {runId:string;stats?:AgentReplyStats}
/** Input is oldest first. Only raw per-Run figures enter this function. */
export function aggregateTaskStats(segments:readonly TaskStatSegment[],complete=true):AgentReplyStats {
 const rows=[...new Map(segments.map(row=>[row.runId,row])).values()]
 if(!rows.length||rows.length>MAX_TASK_SEGMENTS||!rows.at(-1)?.stats||rows.some(row=>row.stats?.taskScope))throw Error('AGENT_TASK_STATS_INVALID')
 const latest=rows.at(-1)!.stats!,known=rows.flatMap(row=>row.stats?[row.stats]:[])
 const total=(key:keyof AgentReplyStats)=>known.every(s=>typeof s[key]==='number')?known.reduce((n,s)=>n+Number(s[key]),0):undefined
 const reportedTotal=(key:'inputTokens'|'outputTokens')=>known.some(s=>s[key]!==undefined)?known.reduce((n,s)=>n+(s[key]??0),0):undefined
 // Raw stats omit zero cache/reasoning counters once usage was reported.
 const subtype=(key:'cacheReadTokens'|'cacheWriteTokens'|'reasoningTokens')=>known.some(s=>s[key]!==undefined)?known.reduce((n,s)=>n+(s[key]??0),0):undefined
 const stats:AgentReplyStats={requests:known.reduce((n,s)=>n+s.requests,0),tools:known.flatMap(s=>s.tools.map(tool=>({...tool}))),taskScope:{segments:rows.length,knownSegments:known.length,complete:complete&&known.length===rows.length,models:[...new Set(known.flatMap(s=>s.model?[s.model]:[]))],current:{requests:latest.requests,...Object.fromEntries(['inputTokens','outputTokens','totalMs'].filter(k=>latest[k as keyof AgentReplyStats]!==undefined).map(k=>[k,latest[k as keyof AgentReplyStats]]))}}}
 const reported=known.filter(s=>s.inputTokens!==undefined&&s.outputTokens!==undefined).length
 stats.taskScope!.usageComplete=complete&&reported===rows.length
 stats.taskScope!.reportedUsageSegments=reported
 if(known.some(s=>s.usageEstimate)){
  const covered=known.filter(s=>s.usageEstimate||s.inputTokens!==undefined&&s.outputTokens!==undefined)
  const sum=(key:'inputTokens'|'outputTokens'|'reasoningTokens')=>covered.reduce((n,s)=>n+(s.usageEstimate?.[key]??s[key]??0),0)
  stats.usageEstimate={inputTokens:sum('inputTokens'),outputTokens:sum('outputTokens'),reasoningTokens:sum('reasoningTokens'),
   requests:covered.reduce((n,s)=>n+(s.usageEstimate?.requests??s.requests),0),estimatedRequests:known.reduce((n,s)=>n+(s.usageEstimate?.estimatedRequests??0),0),
   complete:complete&&covered.length===rows.length&&covered.every(s=>s.usageEstimate?.complete??true)}
 }
 for(const key of ['totalMs','thinkingMs','costUsd'] as const){const value=total(key);if(value!==undefined)stats[key]=value}
 for(const key of ['inputTokens','outputTokens'] as const){const value=reportedTotal(key);if(value!==undefined)stats[key]=value}
 for(const key of ['cacheReadTokens','cacheWriteTokens','reasoningTokens'] as const){const value=subtype(key);if(value!==undefined)stats[key]=value}
 // First latency belongs to the original task; each pause between Runs is excluded.
 if(rows[0].stats?.firstOutputMs!==undefined)stats.firstOutputMs=rows[0].stats.firstOutputMs
 for(const key of ['model','contextTokens','contextWindow','contextEstimated'] as const)if(latest[key]!==undefined)Object.assign(stats,{[key]:latest[key]})
 if(known.some(s=>s.retries!==undefined))stats.retries=known.reduce((n,s)=>n+(s.retries??0),0)
 if(known.some(s=>s.compactions))stats.compactions=known.reduce((v,s)=>({count:v.count+(s.compactions?.count??0),clearedResults:v.clearedResults+(s.compactions?.clearedResults??0),summarizedMessages:v.summarizedMessages+(s.compactions?.summarizedMessages??0)}),{count:0,clearedResults:0,summarizedMessages:0})
 if(known.some(s=>s.compaction||s.verification)&&known.every(s=>s.answer&&(!s.compactions?.count||s.compaction)||!s.compactions?.count&&!s.verification&&s.inputTokens!==undefined&&s.outputTokens!==undefined)){
  const sum=(values:AgentUsageBucket[]):AgentUsageBucket=>{const bucket:AgentUsageBucket={requests:0,inputTokens:0,outputTokens:0};for(const key of ['requests','inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens','costUsd'] as const)if(values.every(v=>v[key]!==undefined)||key!=='costUsd'&&values.some(v=>v[key]!==undefined))bucket[key]=values.reduce((n,v)=>n+(v[key]??0),0);return bucket}
  stats.answer=sum(known.map(s=>s.answer??{requests:s.requests,inputTokens:s.inputTokens!,outputTokens:s.outputTokens!,...Object.fromEntries(['cacheReadTokens','cacheWriteTokens','reasoningTokens','costUsd'].filter(k=>s[k as keyof AgentReplyStats]!==undefined).map(k=>[k,s[k as keyof AgentReplyStats]]))}))
  if(known.some(s=>s.compaction))stats.compaction=sum(known.map(s=>s.compaction??{requests:0,inputTokens:0,outputTokens:0,costUsd:0}))
  if(known.some(s=>s.verification))stats.verification=sum(known.map(s=>s.verification??{requests:0,inputTokens:0,outputTokens:0,costUsd:0}))
 }
 return stats
}
