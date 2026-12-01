import { AsyncLocalStorage } from 'node:async_hooks'
const actions=new AsyncLocalStorage<number>()
let sequence=0
export function diagnosticActionId():number|undefined{return actions.getStore()}
export function runDiagnosticAction<T>(work:()=>T):T{return actions.run(++sequence,work)}
export function withoutDiagnosticAction<T>(work:()=>T):T{return actions.exit(work)}
