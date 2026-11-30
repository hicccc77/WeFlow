/** Half-open UTF-16 positions in the unmodified public message text. */
export interface MessageTextAnnotation {
  start: number
  end: number
  kind: 'model' | 'quote'
  startLabel?: string
  endLabel?: string
}
