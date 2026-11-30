import { IPC_CHANNELS } from '../shared/bridge.ts'
import type { AgentProductClient } from './agent-product-client.ts'
import type { AgentTaskClient } from './agent-task-client.ts'
import * as wire from './agent-workbench-wire.ts'

interface IpcRegistrar {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => Promise<unknown>): void
}

export interface AgentWorkbenchIpcOptions {
  tasks: AgentTaskClient
  products: AgentProductClient
  /** Opens the system folder picker for a workspace grant, parented to the caller's window; `null` when the user cancels. */
  chooseFolder(event: unknown): Promise<string | null>
  /** Checks the caller before and after each call, as the other agent channels do. */
  guard(event: unknown, action: () => Promise<unknown>): Promise<unknown>
}

/**
 * Registers the renderer's calls for deep-analysis tasks, objectives, workspaces, the action ledger
 * and table recalculation. Each argument is type-checked before it reaches a client.
 */
export function registerAgentWorkbenchIpc(ipc: IpcRegistrar, { tasks, products, chooseFolder, guard }: AgentWorkbenchIpcOptions): void {
  const handle = (channel: string, operation: (...args: unknown[]) => Promise<unknown>): void => {
    ipc.handle(channel, (event, ...args) => guard(event, () => operation(...args)))
  }

  handle(IPC_CHANNELS.agentTaskCreate, (input, key) => tasks.createTask(wire.deepAnalysisTaskInput(input), wire.idempotencyKey(key)))
  handle(IPC_CHANNELS.agentTaskList, options => tasks.listTasks(wire.taskListOptions(options)))
  handle(IPC_CHANNELS.agentTaskGet, taskId => tasks.getTask(wire.text(taskId)))
  handle(IPC_CHANNELS.agentTaskAddGuidance, (taskId, revision, body) =>
    tasks.addGuidance(wire.text(taskId), wire.integer(revision), wire.text(body)))
  handle(IPC_CHANNELS.agentTaskTransition, (taskId, revision, to) =>
    tasks.transitionTask(wire.text(taskId), wire.integer(revision), wire.taskState(to)))
  handle(IPC_CHANNELS.agentTaskCreateTableArtifact, (taskId, input) => tasks.createArtifact(wire.text(taskId), wire.tableArtifactInput(input)))
  handle(IPC_CHANNELS.agentTaskSetBudget, (taskId, budgetLimit) => tasks.setTaskBudget(wire.text(taskId), wire.integer(budgetLimit)))
  handle(IPC_CHANNELS.agentTaskListDelegations, taskId => tasks.listDelegations(wire.text(taskId)))
  handle(IPC_CHANNELS.agentTaskCreateDelegation, (taskId, input, key) =>
    tasks.createDelegation(wire.text(taskId), wire.delegationInput(input), wire.idempotencyKey(key)))
  handle(IPC_CHANNELS.agentTaskArtifacts, taskId => tasks.listArtifacts(wire.text(taskId)))
  handle(IPC_CHANNELS.agentTaskArtifact, artifactId => tasks.getArtifact(wire.text(artifactId)))
  handle(IPC_CHANNELS.agentTaskReviseArtifact, (artifactId, revision, input) =>
    tasks.reviseArtifact(wire.text(artifactId), wire.integer(revision), wire.artifactRevisionInput(input)))
  handle(IPC_CHANNELS.agentTaskStartAnalysis, (taskId, revision, key, strategy) =>
    tasks.startAnalysis(wire.text(taskId), wire.integer(revision), wire.idempotencyKey(key), wire.analysisStrategy(strategy)))
  handle(IPC_CHANNELS.agentTaskReadAnalysis, taskId => tasks.readAnalysis(wire.text(taskId)))
  handle(IPC_CHANNELS.agentTaskAssociations, taskId => tasks.listAssociations(wire.text(taskId)))
  handle(IPC_CHANNELS.agentTaskCreateAssociation, (taskId, input) =>
    tasks.createAssociation(wire.text(taskId), wire.associationCreateInput(input)))
  handle(IPC_CHANNELS.agentTaskChangeAssociation, (taskId, associationId, input) =>
    tasks.changeAssociation(wire.text(taskId), wire.text(associationId), wire.associationChangeInput(input)))

  handle(IPC_CHANNELS.agentProductCreateObjective, (input, key) =>
    products.createObjective(wire.objectiveInput(input), wire.idempotencyKey(key)))
  handle(IPC_CHANNELS.agentProductListObjectives, options => products.listObjectives(wire.limitOptions(options)))
  handle(IPC_CHANNELS.agentProductGetObjective, objectiveId => products.getObjective(wire.text(objectiveId)))
  handle(IPC_CHANNELS.agentProductChangeObjectiveState, (objectiveId, revision, to, reason) =>
    products.changeObjectiveState(wire.text(objectiveId), wire.integer(revision), wire.objectiveUserState(to), wire.text(reason)))
  handle(IPC_CHANNELS.agentProductChangeObjectiveGoal, (objectiveId, revision, change) =>
    products.changeObjectiveGoal(wire.text(objectiveId), wire.integer(revision), wire.goalChange(change)))
  handle(IPC_CHANNELS.agentProductRaiseObjectiveBudget, (objectiveId, revision, budgetLimit) =>
    products.raiseObjectiveBudget(wire.text(objectiveId), wire.integer(revision), wire.integer(budgetLimit)))
  handle(IPC_CHANNELS.agentProductScheduleObjectiveWake, (objectiveId, revision, wake) =>
    products.scheduleObjectiveWake(wire.text(objectiveId), wire.integer(revision), wire.wakeInput(wake)))
  ipc.handle(IPC_CHANNELS.agentProductChooseWorkspaceFolder, event => guard(event, () => chooseFolder(event)))
  handle(IPC_CHANNELS.agentProductGrantWorkspace, grant => products.grantWorkspace(wire.workspaceGrantInput(grant)))
  handle(IPC_CHANNELS.agentProductListWorkspaces, options => products.listWorkspaces(wire.taskScopedOptions(options)))
  handle(IPC_CHANNELS.agentProductRevokeWorkspace, (leaseId, revision) =>
    products.revokeWorkspace(wire.text(leaseId), wire.integer(revision)))
  handle(IPC_CHANNELS.agentProductReadWorkspaceFile, (leaseId, path, options) =>
    products.readWorkspaceFile(wire.text(leaseId), wire.text(path), wire.readOptions(options)))
  handle(IPC_CHANNELS.agentProductListActions, options => products.listActions(wire.taskScopedOptions(options)))
  handle(IPC_CHANNELS.agentProductGetAction, actionId => products.getAction(wire.text(actionId)))
  handle(IPC_CHANNELS.agentProductRecalculateArtifact, (artifactId, revision) =>
    products.recalculateArtifact(wire.text(artifactId), wire.integer(revision)))
}
