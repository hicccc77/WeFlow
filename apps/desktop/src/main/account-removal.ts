export type AccountRemovalResult = {
  removed: boolean
  selectedAccountId: string
  confirmationRequired?: boolean
  pendingOperations?: number
  recoveryRetained?: boolean
}

/** A refusal is a preview. Only a fresh local confirmation enables detachment. */
export async function removeAccountWithConfirmation(
  remove: (allowUnfinished: boolean) => Promise<AccountRemovalResult>,
  confirm: (pendingOperations: number) => Promise<boolean>,
  revalidate: () => Promise<void>,
): Promise<AccountRemovalResult> {
  const preview = await remove(false)
  if (!preview.confirmationRequired) {
    if (!preview.removed) throw new Error('ACCOUNT_REMOVE_RECOVERY_REQUIRED')
    return preview
  }
  if (!await confirm(preview.pendingOperations ?? 0)) return { removed: false, selectedAccountId: '' }
  await revalidate()
  const result = await remove(true)
  if (result.confirmationRequired || !result.removed) throw new Error('ACCOUNT_REMOVE_RECOVERY_REQUIRED')
  return result
}
