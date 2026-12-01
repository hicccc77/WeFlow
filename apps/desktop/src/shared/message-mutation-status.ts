// Only these errors prove that an edit was denied before Native mutation
// dispatch. Unknown transport/module/receipt errors remain unresolved.
export function messageMutationRequiresReconciliation(code: string): boolean {
  return !new Set([
    'CAPABILITY_LICENSE_REQUIRED', 'security.feature_not_granted', 'MESSAGE_MUTATION_REQUEST_INVALID',
    'MESSAGE_MUTATION_FIELDS_INVALID', 'MESSAGE_MUTATION_MEDIA_REF_INVALID',
    'MESSAGE_MUTATION_LOCATOR_REQUIRED', 'component.not_configured',
    'MESSAGE_MUTATION_DISPATCH_REVOKED',
    // Native resource description rejects these before a permit or execution.
    'WCDB_MUTATION_SELF_IDENTITY_UNAVAILABLE', 'WCDB_MUTATION_SELF_IDENTITY_AMBIGUOUS',
    'component.not_entitled', 'component.locked', 'component.windows_x64_only', 'component.platform_unsupported',
    // The Engine is still downloading the edit component: answered before any permit.
    'component.downloading',
    // The module rolled the single attempt back before COMMIT was issued.
    'component.mutation_not_committed'
  ]).has(code)
}
