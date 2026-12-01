import { allowedAvatarUrl } from './avatar-url-policy.ts'

export const CONTACT_EXACT_PREFIX = '__alpha_contact_exact:'

export function localAvatarDataUri(value?: string): string | undefined {
  if (!value || value.length > 349_552) return undefined
  return /^data:image\/(?:jpeg|png|gif|webp|bmp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : undefined
}

export type AvatarSource = { kind: 'data' | 'remote'; value: string }

/** Opaque identifiers, local paths and malformed data are unavailable sources, never IPC URLs. */
export function classifyAvatarSource(value: unknown): AvatarSource | undefined {
  if (typeof value !== 'string') return undefined
  const local = localAvatarDataUri(value)
  if (local) return { kind: 'data', value: local }
  const remote = allowedAvatarUrl(value)
  return remote ? { kind: 'remote', value: remote } : undefined
}

/** A bad contact reference cannot shadow a usable conversation avatar; failures belong to sources. */
export function selectAvatarSource(uri: unknown, profileRef: unknown, failed: readonly string[] = []): AvatarSource | undefined {
  return [classifyAvatarSource(profileRef), classifyAvatarSource(uri)]
    .find(source => source !== undefined && !failed.includes(source.value))
}

export function needsAvatarContact(uri: unknown, failed: readonly string[] = []): boolean {
  const source = classifyAvatarSource(uri)
  return !source || failed.includes(source.value)
}

/** Raster data stays local; only a validated public CDN URL reaches the bounded reader. */
export async function readAvatarSource(value: unknown, readRemote: (url: string) => Promise<string>): Promise<string> {
  const source = classifyAvatarSource(value)
  if (!source) return ''
  if (source.kind === 'data') return source.value
  const data = localAvatarDataUri(await readRemote(source.value))
  if (!data) throw new Error('AVATAR_CONTENT_INVALID')
  return data
}
