import { createContext, useContext } from 'react'

/**
 * True while floating layers must not appear (for example while 导出图片 runs).
 * Select, Tooltip, InfoHint and ChartTooltip close and render nothing while it is set.
 */
export const OverlaySuppressedContext = createContext(false)
export const useOverlaySuppressed = () => useContext(OverlaySuppressedContext)
