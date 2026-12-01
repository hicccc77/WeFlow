/**
 * Renderer mirror of the xkey password policy, so the form can explain a
 * problem before sending anything. xkey re-checks every rule.
 */
export const APP_LOCK_PASSWORD_MIN = 8
export const APP_LOCK_PASSWORD_MAX = 128

/** Failures answered without a wait; mirrors xkey `FREE_ATTEMPTS`. */
export const APP_LOCK_FREE_ATTEMPTS = 5

function isSimpleSequence(chars: readonly string[]): boolean {
  const codes = chars.map(char => char.codePointAt(0) ?? 0)
  const steps = (delta: number) => codes.every((code, index) => index === 0 || code - codes[index - 1] === delta)
  return steps(1) || steps(-1)
}

/** First problem with a new password, or '' when it may be submitted. */
export function newApplicationLockPasswordProblem(password: string, confirmation: string): string {
  const normalized = password.normalize('NFC')
  const chars = [...normalized]
  if (chars.length === 0) return '请输入新密码'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(normalized) || normalized.trim() !== normalized) {
    return '密码不能包含换行等控制字符，开头和结尾也不能是空格'
  }
  if (chars.length < APP_LOCK_PASSWORD_MIN) return `密码至少需要 ${APP_LOCK_PASSWORD_MIN} 个字符`
  if (chars.length > APP_LOCK_PASSWORD_MAX) return `密码不能超过 ${APP_LOCK_PASSWORD_MAX} 个字符`
  if (chars.every(char => char === chars[0]) || isSimpleSequence(chars)) {
    return '密码过于简单，请不要只重复一个字符或使用 12345678 这类连续字符'
  }
  if (confirmation.normalize('NFC') !== normalized) return '两次输入的密码不一致'
  return ''
}

/** "0:25" / "14:59" for the throttle countdown. */
export function formatApplicationLockWait(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Line under a wrong password: how many tries remain before a wait starts. */
export function applicationLockAttemptsHint(failedAttempts: number): string {
  const left = APP_LOCK_FREE_ATTEMPTS - failedAttempts
  if (failedAttempts <= 0 || left > 2) return ''
  if (left <= 0) return '再输错会继续延长等待时间。'
  return `再输错 ${left} 次后需要等待一段时间才能重试。`
}
