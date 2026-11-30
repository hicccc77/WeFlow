const identifiers = new Map<string,string>()
/** Cross-language opaque identifier. Never pass an error message or user value. */
export function diagnosticNumber(symbol: string): string {
  const cached = identifiers.get(symbol)
  if (cached !== undefined) return cached
  let value = 14695981039346656037n
  const text = 'alpha.diagnostic.code.v2\0' + symbol
  for (let index = 0; index < text.length; index++) value = BigInt.asUintN(64, (value ^ BigInt(text.charCodeAt(index))) * 1099511628211n)
  const identifier = String(100000000000000n + value % 900000000000000n)
  // Call sites are static; bound memory even for a stream of unknown symbols.
  if (identifiers.size >= 2048) identifiers.delete(identifiers.keys().next().value!)
  identifiers.set(symbol,identifier)
  return identifier
}
