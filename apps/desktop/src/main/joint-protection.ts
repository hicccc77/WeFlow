import { isNativeReference } from '../../../../contracts/security/lite-startup.ts'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'

export const JOINT_PROTECTION_ERROR = 'RUNTIME_SESSION_REJECTED'

// Opaque 15-digit diagnostic identifiers for terminal runtime rejections.
const terminalFailureIds = new Set([
  '269845598108899', '288633065331482', '176328143360449', '557119380130437', '115609347530257',
  '962804838391727', '683451532848001', '823785083162153', '519285723336024', '909881588869998',
  '940867693505835', '167901501881615', '978228066998591', '979327578626802', '980427090255013',
  '972730508857536', '973830020485747', '974929532113958', '976029043742169', '125491057676203',
  '732267009452793', '824811616596257', '694822274730202', '967319812891423', '133820705284272',
  '431872962155047', '961796963109164', '747945716685980', '829694933042442', '156534253506902',
  '871895616215737', '334907910888598', '973134928952027', '788421977536681', '880172602602713',
  '123338708004018', '625163912543409', '429776217670136', '705744912011041', '134523460253474',
  '312592056455106', '994015870229287', '425853067325457', '699847448802380', '528421803599032',
  '187347778675403', '740077277365851', '255824881022796', '454056932827181', '739875310942552',
  '930494651112490'
])

/** Only terminal runtime/integrity failures trip this latch; network/media/input errors do not. */
export function isProtectionFailure(code: string): boolean {
  return isNativeReference(code) || terminalFailureIds.has(code) || terminalFailureIds.has(diagnosticNumber(code))
}

export class ProtectionLatch {
  private failure: string | null = null
  private readonly stop: (code: string) => void
  constructor(stop: (code: string) => void) { this.stop = stop }
  get failed(): boolean { return this.failure !== null }
  get code(): string | null { return this.failure }
  require(): void { if (this.failure) throw Error(this.failure) }
  trip(code: string): void {
    if (this.failure) return
    this.failure = isProtectionFailure(code) ? code : JOINT_PROTECTION_ERROR
    this.stop(this.failure)
  }
}
