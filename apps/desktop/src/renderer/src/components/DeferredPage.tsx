import { lazy, Suspense, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { PageLoadBoundary } from './PageLoadBoundary'

type Page = ComponentType<{ active: boolean }>

/** A failed lazy promise is cached by React; retry creates a new page loader only. */
export function DeferredPage({ load, active, title, loading, fallback }: {
  load: () => Promise<{ default: Page }>
  active: boolean
  title: string
  loading: string
  fallback?: ReactNode
}) {
  const [attempt, setAttempt] = useState(0)
  const Page = useMemo(() => lazy(load), [load, attempt])
  return <PageLoadBoundary key={attempt} title={title} onRetry={() => setAttempt(value => value + 1)}>
    <Suspense fallback={fallback ?? <div className="page-load-failure" role="status" data-startup-pending>{loading}</div>}><Page active={active} /></Suspense>
  </PageLoadBoundary>
}
