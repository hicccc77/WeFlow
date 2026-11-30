import { GEMINI_WEB_KIND } from '../shared/agent-gemini-web-protocol.ts'
/** One account writer and one guarded, local-only Studio transport per credential backend. */
import type { Session } from 'electron'
import { AiStudioBrowser } from './agent-aistudio-browser.ts'
import { ChatGptCredentialOwner } from './agent-chatgpt-credential-owner.ts'
import { openChatGptCredentialEndpoint } from './agent-chatgpt-credential-endpoint.ts'
interface Store { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
export async function openAgentAccountBackend(options: {
  accounts: Store; sessions: Store; studio: Store; gemini: Store; tokenFile: string; fetch: typeof fetch
  guard(operation: 'use' | 'manage' | 'release'): Promise<void>
  configureSession(session: Session): Promise<void>
  studioRuntimeRoots?:import('./agent-aistudio-runtime-build.ts').AiStudioRuntimeRoots
  studioRuntimeReference?:(images:import('./agent-aistudio-runtime-build.ts').AiStudioRuntimeImages)=>Promise<void>
  onStop?(): void
}) {
  let endpoint: Awaited<ReturnType<typeof openChatGptCredentialEndpoint>> | undefined
  const studio = new AiStudioBrowser(options.studio, options.configureSession, () => options.guard('use'),options.studioRuntimeRoots,undefined,options.studioRuntimeReference,'aistudio',()=>gemini.sharedGoogleLogin())
  const gemini = new AiStudioBrowser(options.gemini, options.configureSession, () => options.guard('use'),options.studioRuntimeRoots,undefined,options.studioRuntimeReference,'gemini-web',()=>studio.sharedGoogleLogin())
  const owner = new ChatGptCredentialOwner(options.accounts, { tokenFile: options.tokenFile, fetch: options.fetch,
    studioCredential: (id, record) => {
      if (!endpoint || !record.accessToken || !record.authorizationId) throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
      // Preparing a guarded credential may warm the saved web session in
      // parallel with the local model runtime. It never starts a model Run.
      void (record.provider===GEMINI_WEB_KIND?gemini:studio).warm(record).catch(() => undefined)
      return JSON.stringify({ schema: record.provider===GEMINI_WEB_KIND?'alpha.gemini-web.runtime.v1':'alpha.aistudio.runtime.v1', endpoint: endpoint.endpoint.url + (record.provider===GEMINI_WEB_KIND?'/gemini-web':'/studio'), token: record.accessToken, providerId: id, authorizationId: record.authorizationId })
    } })
  try { endpoint = await openChatGptCredentialEndpoint({ owner, studio, gemini, sessions: options.sessions, guard: options.guard, onStop: options.onStop }); return { owner, endpoint } }
  catch (error) { await studio.close(); await gemini.close(); await owner.close(); throw error }
}
