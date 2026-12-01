import type { ConversationGroup } from '../../../conversation-list'

/** Local vector versions of WeChat's special session avatars. */
export function SpecialConversationAvatar({ kind, name }: { kind: ConversationGroup | 'notification'; name: string }) {
  return <span className="conversation-avatar special-conversation-avatar" aria-label={name}>
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
      {kind === 'notification' && <>
        <path fill="#ff8824" d="M0 0h64v64H0z" />
        <path fill="#fff" d="M21 27 47 18a1.5 1.5 0 0 1 2 1.4v26.2a1.5 1.5 0 0 1-2 1.4l-26-9V27Z" />
        <path stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" d="M16 28v9m5-10v12m6 1v4l8 2v-3" />
      </>}
      {kind === 'service' && <>
        <path fill="#08b4f4" d="M0 0h64v64H0z" />
        <path fill="#fff" d="m23.5 18.5 8 13a1 1 0 0 1 0 1l-8 13a2 2 0 0 1-3.4 0l-7.3-13a1 1 0 0 1 0-1l7.3-13a2 2 0 0 1 3.4 0Zm20.4 0 7.3 13a1 1 0 0 1 0 1l-7.3 13a2 2 0 0 1-3.4 0l-8-13a1 1 0 0 1 0-1l8-13a2 2 0 0 1 3.4 0Z" />
      </>}
      {kind === 'official' && <>
        <path fill="#1686ed" d="M0 0h64v64H0z" />
        <path fill="#fff" d="M17.5 18.5c4 1.6 8.7 4.1 11 6.8 1 1.2 1.5 2.6 1.5 4.2v16c-3.4-1.5-7.5-3.6-9.8-5.9-2-2-3.2-4.8-3.2-7.6V19a.5.5 0 0 1 .5-.5Zm29 0c-4 1.6-8.7 4.1-11 6.8-1 1.2-1.5 2.6-1.5 4.2v16c3.4-1.5 7.5-3.6 9.8-5.9 2-2 3.2-4.8 3.2-7.6V19a.5.5 0 0 0-.5-.5Z" />
      </>}
      {kind === 'folded' && <>
        <path fill="#ffa132" d="M32 14a18 18 0 0 0-14 29.3L17 50l7-3.9A18 18 0 1 0 32 14Z" />
        <circle cx="46" cy="46" r="9" fill="#ffa132" stroke="var(--card)" strokeWidth="2.5" />
        <path stroke="#fff" strokeWidth="2" strokeLinecap="round" d="M42 46h8" />
      </>}
    </svg>
  </span>
}
