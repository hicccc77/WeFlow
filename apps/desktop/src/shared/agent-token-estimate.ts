/** Request-size scale used by the context budget, never provider billing. */
export interface TokenEstimateCounter { ascii: number; other: number }
export function addEstimatedText(counter: TokenEstimateCounter, text: string): void {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code <= 0x7f) counter.ascii++
    else if (code < 0xd800 || code > 0xdbff) counter.other++
  }
}
export function estimatedTextTokens(counter: TokenEstimateCounter): number {
  return Math.ceil(counter.ascii / 4) + counter.other
}
