export type ContactAliasDiagnosticRecord = {
  sourceChanged: number; sourceKind: number; recordKind: number; candidateRows: number; aliasState: number
  aliasTypeMask: number; aliasColumnMask: number; expectedMatches: number; fieldsSkipped: number
  fieldIndex: number; fieldType: number; fieldKind: number
}
export type ContactAliasDiagnostic = {
  records: ContactAliasDiagnosticRecord[]; selectedSource: number; matched: boolean
  incomplete: boolean; code: string
}
