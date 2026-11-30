/** Capture runtime configuration, not the developer's release/account secrets. */
const operatingSystem = new Set(['path','pathext','home','userprofile','appdata','localappdata','programdata','systemroot','systemdrive','comspec','temp','tmp','lang','lc_all',
  'ssl_cert_file','ssl_cert_dir','node_extra_ca_certs','node_use_env_proxy','http_proxy','https_proxy','all_proxy','no_proxy'])
const flags = new Set(['ALPHA_KEY_ROUTING','ALPHA_MESSAGE_ROUTING','ALPHA_BIZ_ROUTING','ALPHA_WXPROTO_COMPONENT_ROUTING','ALPHA_WORKER_SUPERVISOR',
  'ALPHA_NATIVE_VAULT_KEY_PROVIDER','ALPHA_COMPONENT_DELIVERY_MODE','ALPHA_WCDB_WRITER_PROFILE','ALPHA_WCDB_WRITER_SHA256',
  'ALPHA_AGENT_TIMEOUT_MS','ALPHA_AGENT_ALLOW_INSECURE_HTTP','ALPHA_GATEWAY_MESSAGE_ROUTING','ALPHA_GATEWAY_BIZ_ROUTING'])
export function captureAgentSessionEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([name, value]) => {
    if (value === undefined) return false
    if (operatingSystem.has(name.toLowerCase())) return true
    if (!name.startsWith('ALPHA_') || /(?:PUBLISH|DISTRIBUTION|SIGNING_PRIVATE|API_KEY|MEMORY_KEY_HEX)/.test(name)) return false
    return flags.has(name) || /(?:_PATH|_ROOT|_DIR|_FILE|_BASE_URL|_PUBLIC_KEY_HEX)$/.test(name)
  }))
}
