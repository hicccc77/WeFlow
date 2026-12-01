import type { ReactNode } from 'react'
import { ChatAvatar } from '../../../components/workspace/ChatAvatar'
import { TruncatedText } from '../../../components/ui/tooltip/TruncatedText'
import { usePerson } from '../hooks/use-person'

/**
 * Avatar and resolved name of someone a report mentions; `detail` sits under the name.
 * Sizes: xs 20 (inline in a leader row), sm 28, md 40, lg 56, xl 72 (a chapter's headline,
 * ringed in the people ink). A long name ends in an ellipsis and shows in full on hover.
 */
export function ReportPerson({ accountId, username, reportedName, size = 'md', detail }: {
  accountId: string
  username: string | null | undefined
  reportedName?: string
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  detail?: ReactNode
}) {
  const person = usePerson(accountId, username, reportedName)
  return <span className="report-person" data-size={size}>
    <ChatAvatar className="report-avatar" accountId={accountId} username={person.id || undefined} uri={person.avatarUri} name={person.name} />
    <span className="report-person-copy">
      <TruncatedText as="strong" text={person.name} />
      {detail && <small>{detail}</small>}
    </span>
  </span>
}

/** Renders `children(name)` with the resolved name, for sentences that mention someone. */
export function WithPersonName({ accountId, username, reportedName, children }: {
  accountId: string
  username: string | null | undefined
  reportedName?: string
  children(name: string): ReactNode
}) {
  return <>{children(usePerson(accountId, username, reportedName).name)}</>
}
