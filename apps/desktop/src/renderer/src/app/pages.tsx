import { type ComponentType } from 'react'
import type { PageId } from './navigation'
import { AnnualPage } from '../features/annual/AnnualPage'
import { ExportPage } from '../features/export/ExportPage'
import { IntegrationPage } from '../features/integration/IntegrationPage'

export const PAGE_VIEWS: Record<PageId, ComponentType<{ active: boolean }>> = {
  integration: IntegrationPage,
  export: ExportPage,
  annual: AnnualPage
}
