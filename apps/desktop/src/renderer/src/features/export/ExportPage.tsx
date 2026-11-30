import { useWorkspace } from '../../app/workspace-context'
import { ExportCenter } from './components/ExportCenter'
import './export.css'

/**
 * 导出中心. Kept mounted after the first visit (KEEP_ALIVE_PAGES) so the table keeps
 * its filters, selection and counts; the shell's frame hides it. The center is keyed by
 * account and epoch: an account switch drops every selection and record of the old
 * account. Export tasks live outside the page (export-tasks.ts).
 */
export function ExportPage(_: { active: boolean }) {
  const { activeAccountId, accountEpoch } = useWorkspace()
  return <section className="export-page" aria-label="导出中心">
    <ExportCenter key={`${activeAccountId}:${accountEpoch}`} />
  </section>
}
