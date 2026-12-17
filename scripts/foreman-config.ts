export class ForemanConfigError extends Error {}

export function readForemanConfig(env: NodeJS.ProcessEnv) {
  const {
    WORKFLOW_TYPE,
    WORKFLOWS_VERSION,
    TASK_REPOSITORY,
    TASK_ISSUE,
    PLANNER_MODEL,
    CODER_MODEL,
    REVIEWER_MODEL,
    CODER_FIX_MODEL,
    PLANNER_MAX_TURNS,
    CODER_MAX_TURNS,
    REVIEWER_MAX_TURNS,
    CODER_FIX_MAX_TURNS,
  } = env;
  if (!WORKFLOW_TYPE || !TASK_REPOSITORY) {
    throw new ForemanConfigError('WORKFLOW_TYPE and TASK_REPOSITORY are required');
  }
  if (!PLANNER_MODEL || !CODER_MODEL || !REVIEWER_MODEL || !CODER_FIX_MODEL) {
    throw new ForemanConfigError('PLANNER_MODEL, CODER_MODEL, REVIEWER_MODEL and CODER_FIX_MODEL are required');
  }
  // Same pattern as platform-services; catches an unsubstituted Argo tag before the request.
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(WORKFLOW_TYPE)) {
    throw new ForemanConfigError('WORKFLOW_TYPE is not a workflow type name: ' + JSON.stringify(WORKFLOW_TYPE));
  }
  const issueNumber = Number(TASK_ISSUE);
  if (!TASK_ISSUE || !/^\d+$/.test(TASK_ISSUE) || issueNumber <= 0 || issueNumber > 2_147_483_647) {
    throw new ForemanConfigError('TASK_ISSUE must be a positive 32-bit integer');
  }

  if (WORKFLOWS_VERSION && !/^[0-9A-Za-z][0-9A-Za-z._+-]{0,99}$/.test(WORKFLOWS_VERSION)) {
    throw new ForemanConfigError('WORKFLOWS_VERSION is not a valid Git version');
  }
  const stepTurnCaps: Record<string, number> = {};
  for (const [step, value] of Object.entries({
    planner: PLANNER_MAX_TURNS,
    coder: CODER_MAX_TURNS,
    reviewer: REVIEWER_MAX_TURNS,
    'coder-fix': CODER_FIX_MAX_TURNS,
  })) {
    if (!value) {
      continue;
    }
    const turns = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(turns) || turns <= 0) {
      throw new ForemanConfigError(step + ' turn cap must be a positive integer');
    }
    stepTurnCaps[step] = turns;
  }

  return {
    workflowType: WORKFLOW_TYPE,
    repository: TASK_REPOSITORY,
    issueNumber,
    workflowsVersion: WORKFLOWS_VERSION || undefined,
    stepTurnCaps: Object.keys(stepTurnCaps).length ? stepTurnCaps : undefined,
    // Optional run summary. Cost uses the pod annotation flok-ai.com/model.
    stepModels: {
      planner: PLANNER_MODEL,
      coder: CODER_MODEL,
      reviewer: REVIEWER_MODEL,
      'coder-fix': CODER_FIX_MODEL,
    },
  };
}
