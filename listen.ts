import {IntegrationHttpServer} from './apps/desktop/src/main/integration-http.ts'
import {IntegrationService, type IntegrationBackend} from './apps/desktop/src/main/integration-service.ts'
import {IntegrationArtifacts} from './apps/desktop/src/main/integration-artifacts.ts'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

export async function listen(backend: IntegrationBackend, port: number) {
  // Grants live in the native engine. No task persistence or credential files.
  const service = new IntegrationService({async load(){return null}, async save(){}},
    backend, new IntegrationArtifacts(join(tmpdir(),'weflow-unused')))
  await service.configure(true,port || 17870)
  const http = new IntegrationHttpServer(service)
  await http.listen(port)
  return http
}
