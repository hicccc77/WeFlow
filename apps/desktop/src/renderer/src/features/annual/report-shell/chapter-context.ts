import { createContext } from 'react'

/** What each chapter's folio prints in an exported image: "2025 年度报告 · 3 / 12". */
export type ChapterFolio = { title: string; total: number }

/** Provided by ReportShell; chapters read it for their folio line. */
export const ChapterFolioContext = createContext<ChapterFolio>({ title: '', total: 0 })
