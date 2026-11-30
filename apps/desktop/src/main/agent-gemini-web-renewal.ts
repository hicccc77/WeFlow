import type {Session} from 'electron'

const ROTATE='https://accounts.google.com/RotateCookies'
const TICKETS=new Set(['__Secure-1PSIDTS','__Secure-3PSIDTS'])
/** Google's short-lived website ticket is independent of the saved login.
 * Protocol reference: zexadev/gemini-web2api-go ce95dda9f6848ed113e9b6b616183a1c55db35c5, rotate.go.
 * Only the long-lived renewal cookie is sent, never a possibly superseded
 * short ticket or the account's entire cookie jar.
 * Rejection leaves the existing login intact and never triggers a sign-in.
 */
export async function renewGeminiWebSession(session:Session,signal:AbortSignal):Promise<{changed:boolean;retryMs:number}>{
  const cookies=await session.cookies.get({url:'https://accounts.google.com/'})
  const pair=cookies.filter(cookie=>cookie.name==='__Secure-1PSID')
  if(!pair.some(cookie=>cookie.name==='__Secure-1PSID'))return{changed:false,retryMs:10*60_000}
  let response:Response
  try{response=await session.fetch(ROTATE,{method:'POST',redirect:'error',credentials:'omit',signal,
    referrer:'https://accounts.google.com/',headers:{'content-type':'application/json',accept:'*/*',origin:'https://accounts.google.com',
      cookie:pair.map(cookie=>cookie.name+'='+cookie.value).join('; '),'cache-control':'no-cache',pragma:'no-cache'},
    // This is Google's JSPB sentinel, deliberately not JSON.stringify([0,...]).
    body:'[000,"-0000000000000000000"]'})}
  catch{return{changed:false,retryMs:60_000}}
  try{
    if(!response.ok)return{changed:false,retryMs:response.status===429?10*60_000:60_000}
    let changed=false
    for(const raw of response.headers.getSetCookie()){
      const match=/^([^=;]+)=([^;]*)/.exec(raw)
      if(!match||!TICKETS.has(match[1]!)||!match[2]||match[2].length>8192||/[\r\n]/.test(match[2]))continue
      const expires=/;\s*expires=([^;]+)/i.exec(raw),maxAge=/;\s*max-age=(\d+)/i.exec(raw)
      const expirationDate=maxAge?Date.now()/1000+Number(maxAge[1]):expires?Date.parse(expires[1]!)/1000:undefined
      if(expirationDate!==undefined&&(!Number.isFinite(expirationDate)||expirationDate<=Date.now()/1000))continue
      await session.cookies.set({url:'https://google.com/',domain:'.google.com',path:'/',name:match[1]!,value:match[2]!,
        httpOnly:true,secure:true,sameSite:'no_restriction',...(expirationDate===undefined?{}:{expirationDate})})
      changed=changed||!cookies.some(cookie=>cookie.name===match[1]&&cookie.value===match[2])
    }
    return{changed,retryMs:10*60_000}
  }finally{await response.body?.cancel().catch(()=>undefined)}
}
