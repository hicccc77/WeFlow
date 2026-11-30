import { CHAT_EXPORT_FORMATS } from '../shared/chat-export-formats.ts'
import { chatExportBaseName } from '../shared/chat-export-files.ts'
import { dirname, isAbsolute, normalize, relative, sep } from 'node:path'

export function chatExportSaveOptions(format: unknown, conversationName: unknown) {
  const metadata = CHAT_EXPORT_FORMATS.find((item) => item.id === format)
  if (!metadata || typeof conversationName !== 'string') throw new Error('EXPORT_DIALOG_REQUEST_INVALID')
  const name = chatExportBaseName(conversationName)
  return {
    title: '保存聊天记录',
    defaultPath: `${name}.${metadata.extension}`,
    filters: [{ name: metadata.name, extensions: [metadata.extension] }]
  }
}

/** Only reveal output acknowledged by Engine for this renderer, not arbitrary paths. */
export class ChatExportReceipts {
  private readonly paths = new Map<number, Set<string>>()
  private readonly manifests = new Map<number, Set<string>>()
  private readonly approvedFiles = new Map<number, Set<string>>()
  private readonly approvedDirectories = new Map<number, Set<string>>()
  private readonly directories = new Map<number, Set<string>>()
  private approve(targets: Map<number, Set<string>>, sender: number, path: string): void {
    if (!isAbsolute(path) || path.includes('\0')) return
    const entries = targets.get(sender) ?? new Set<string>()
    entries.add(normalize(path)); targets.set(sender, entries)
  }
  approveFile(sender: number, path: string): void { this.approve(this.approvedFiles, sender, path) }
  /** Exactly a file the save dialog returned to this renderer. */
  isApprovedFile(sender: number, path: unknown): path is string {
    return typeof path === 'string' && isAbsolute(path) && !path.includes('\0') && (this.approvedFiles.get(sender)?.has(normalize(path)) ?? false)
  }
  approveDirectory(sender: number, path: string): void { this.approve(this.approvedDirectories, sender, path) }
  /** A dialog-approved destination can be inspected even when Engine's response was lost. */
  pendingDirectory(sender: number, path: unknown): string | undefined {
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) return undefined
    const target = normalize(path), directory = dirname(target)
    if (this.approvedFiles.get(sender)?.has(target)) return directory
    for (const root of this.approvedDirectories.get(sender) ?? []) {
      const child = relative(root, target)
      // Only open the original dialog-approved root, never a renderer-supplied
      // subdirectory. Batch files live one or more levels below that root.
      if (child && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)) return root
    }
    return undefined
  }
  record(sender: number, path: string): void {
    if (!path || path.includes('\0')) return
    const entries = this.paths.get(sender) ?? new Set<string>()
    entries.delete(path)
    entries.add(path)
    this.paths.set(sender, entries)
  }
  has(sender: number, path: unknown): path is string {
    return typeof path === 'string' && (this.paths.get(sender)?.has(path) ?? false)
  }
  /** A folder an export created (an export job's own folder): reveal opens it instead of its parent. */
  recordDirectory(sender: number, path: string): void {
    if (!path || path.includes('\0')) return
    const entries = this.directories.get(sender) ?? new Set<string>()
    entries.add(path); this.directories.set(sender, entries)
  }
  hasDirectory(sender: number, path: unknown): path is string {
    return typeof path === 'string' && (this.directories.get(sender)?.has(path) ?? false)
  }
  recordManifest(sender: number, path: string): void {
    this.record(sender, path)
    if (!path || path.includes('\0')) return
    const entries = this.manifests.get(sender) ?? new Set<string>()
    entries.add(path); this.manifests.set(sender, entries)
  }
  hasManifest(sender: number, path: unknown): path is string {
    return typeof path === 'string' && (this.manifests.get(sender)?.has(path) ?? false)
  }
  clear(sender: number): void {
    this.paths.delete(sender); this.manifests.delete(sender); this.approvedFiles.delete(sender); this.approvedDirectories.delete(sender); this.directories.delete(sender)
  }
}
