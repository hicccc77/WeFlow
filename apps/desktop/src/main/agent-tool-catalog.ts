import type { AgentModelProfile } from '../shared/agent-model-catalog.ts'

export const VIEW_CHAT_IMAGES_TOOL = 'alpha.media.view_chat_images'
/** Reads of the folders the user granted in 任务与目标 › 工作区; a folder grant is the user's consent. */
export const WORKSPACE_LIST_TOOL = 'alpha.workspace.list_folders'
export const WORKSPACE_READ_TOOL = 'alpha.workspace.read_file'

/**
 * The built-in tools the in-app AI is offered. A short catalog is a better
 * catalog: every extra tool costs context on every turn and gives the model
 * another way to pick the wrong one. Left out on purpose: media "URL" tools
 * (they answer with local links a remote model cannot open; pictures go through
 * view_chat_images), the mobile bundles (they repeat chat/contacts/moments
 * tools), schedule management for exports, and anything that reads raw tables.
 * Names outside the built-in namespaces come from the user's own MCP servers and
 * are always passed through.
 */
const BUILT_IN = new Set([
  'alpha.agent.save_working_state',
  'alpha.agent.list_notes', 'alpha.agent.read_note', 'alpha.agent.update_notes',
  'alpha.agent.set_work_context',
  'alpha.agent.prepare_response', 'alpha.agent.read_response_preparation',
  'alpha.agent.read_preparation_page', 'alpha.agent.read_preparation_opinion_page',
  'alpha.agent.set_analysis_scope', 'alpha.agent.read_analysis_scope',
  'wechat.core.list_accounts',
  'wechat.chat.list_sessions',
  'wechat.chat.resolve_session',
  'wechat.chat.get_messages',
  'wechat.chat.get_message_around',
  'wechat.chat.get_message_anchor',
  'wechat.chat.get_daily_message_counts',
  'wechat.chat.list_search_senders',
  'alpha.messages.search_page',
  'alpha.messages.resolve_search_hit',
  'wechat.contacts.resolve_contact',
  'wechat.contacts.get_contact_profile',
  'wechat.contacts.get_group_members',
  'wechat.contacts.list_contacts',
  'wechat.moments.list_users',
  'wechat.moments.list_timeline',
  'wechat.favorites.list_items',
  'wechat.biz.list_accounts',
  'wechat.biz.get_messages',
  'wechat.analytics.get_chat_report',
  'wechat.analytics.get_account_report',
  'alpha.exports.start',
  WORKSPACE_LIST_TOOL,
  WORKSPACE_READ_TOOL,
  VIEW_CHAT_IMAGES_TOOL,
  'alpha.media.read_chat_file', 'alpha.media.copy_chat_attachment',
  'alpha.media.transcribe_voice',
  'alpha.workspace.request_folder', 'alpha.workspace.create_pdf',
  'alpha.advanced.ensure_configuration',
  'alpha.workspace.list_directory', 'alpha.workspace.read_text', 'alpha.workspace.read_image',
  'alpha.workspace.transform_image',
  'alpha.workspace.document_schema', 'alpha.workspace.read_document', 'alpha.workspace.create_document', 'alpha.workspace.edit_document',
  'alpha.workspace.write_file', 'alpha.workspace.edit_file', 'alpha.workspace.make_directory', 'alpha.workspace.move_file', 'alpha.workspace.delete_file',
  'alpha.messages.send_text', 'alpha.messages.get_send', 'alpha.messages.cancel_send',
  'alpha.official.export', 'alpha.official.get_export', 'alpha.official.cancel_export',
  'alpha.media.cdn_download', 'alpha.media.get_download', 'alpha.media.cancel_download'
])

const isBuiltIn = (name: string) => name.startsWith('wechat.') || name.startsWith('alpha.')

/** The catalog offered to one run: the built-in short list, pictures only for image-capable models, plus the user's own MCP tools. */
export function agentOfferedTools(names: readonly string[], profile: AgentModelProfile | null | undefined): string[] {
  const taskNotebook=['alpha.agent.list_notes','alpha.agent.read_note','alpha.agent.update_notes'].every(name=>names.includes(name))
  return names.filter(name => {
    if(taskNotebook&&name==='alpha.agent.save_working_state')return false
    if (!isBuiltIn(name)) return true
    if (name.endsWith('_url') || !BUILT_IN.has(name)) return false
    return ![VIEW_CHAT_IMAGES_TOOL, 'alpha.workspace.read_image'].includes(name) || profile?.imageInput === true
  })
}
