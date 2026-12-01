export type FeedbackPosition={x:number;y:number}
/** Keep the entire panel and its drag handle reachable in its own window. */
export function clampFeedbackPosition(position:FeedbackPosition,panel:{width:number;height:number},viewport:{width:number;height:number}):FeedbackPosition {
  const margin=8
  return {x:Math.min(Math.max(margin,position.x),Math.max(margin,viewport.width-panel.width-margin)),
    y:Math.min(Math.max(margin,position.y),Math.max(margin,viewport.height-panel.height-margin))}
}
