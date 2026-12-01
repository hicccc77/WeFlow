export const WCDB_WRITER_PROFILE: 'alpha-wcdb.controlled-writer.v1'
export const WCDB_WRITER_ABI: 'alpha_sqlite_controlled_writer_get_api'
export const WCDB_WRITER_LIBRARY: 'alpha_sqlcipher_controlled_writer.dll'
export const WCDB_WRITER_TARGET: 'windows-x64'
export const WCDB_WRITER_MAX_BYTES: number
export const WCDB_WRITER_CAPABILITIES: readonly ['message.edit.local', 'moments.anti_delete', 'message.anti_recall']
export const WCDB_RETENTION_PROFILE: 'alpha-wcdb.retention-writer.v1'
export const WCDB_RETENTION_LIBRARY: 'alpha_sqlcipher_retention_writer.dll'
export const WCDB_RETENTION_CAPABILITIES: readonly ['moments.anti_delete', 'message.anti_recall']
export type WcdbRetentionTarget = 'windows-x64' | 'windows-arm64' | 'macos-x64' | 'macos-arm64' | 'linux-x64'
export const WCDB_RETENTION_TARGETS: readonly WcdbRetentionTarget[]
export function retentionLibraryName(target: string): string
export function validateWcdbRetentionManifest(manifest: unknown, target: string): { path: string; role: 'retention-writer'; sha256: string; size: number } | null
export function inspectWcdbWriterPe(bytes: Buffer, target?: string): { target: WcdbRetentionTarget; profile: typeof WCDB_WRITER_PROFILE; abi: typeof WCDB_WRITER_ABI }
export function inspectWcdbWriterBinary(bytes: Buffer, target: string): { target: WcdbRetentionTarget; abi: typeof WCDB_WRITER_ABI }
export function verifyWcdbWriterArtifact(bytes: Buffer, expectedSha256: string, expectedSize?: number, profile?: typeof WCDB_WRITER_PROFILE | typeof WCDB_RETENTION_PROFILE, target?: string): { target: WcdbRetentionTarget; profile: typeof WCDB_WRITER_PROFILE | typeof WCDB_RETENTION_PROFILE; abi: typeof WCDB_WRITER_ABI; sha256: string; size: number }
