import type { Model, ModelRequest } from './model.ts';
import type { Telemetry } from './telemetry/index.ts';
import { ModelSpendLimitError } from './model-spend.ts';

type Validation<T> = { value?: T; issues?: readonly string[]; progress?: unknown };

export async function withModelRecovery<T>(
  model: Model, request: ModelRequest,
  validate: (proposal: unknown, previous?: T) => Validation<T> | Promise<Validation<T>>,
  telemetry: Telemetry,
): Promise<T | undefined> {
  const proposal = await model(request);
  const first = await validate(proposal);
  if (!first.issues?.length) return first.value;

  return telemetry.run('agent.recover', async record => {
    let repaired;
    try {
      repaired = await model({
        ...request,
        recovery: true,
        instructions: request.instructions +
          ' Your previous proposal could not fully handle the request. Use the validation feedback to reconsider it against the original request and current state. Preserve verified progress and constraints. If a supported interpretation is clear, return a corrected action. If a detail is genuinely ambiguous, ask one specific question about the detail the user supplied and give likely valid choices. Do not repeat a question the user just tried to answer. Keep validation feedback and implementation details out of the user-facing answer.',
        input: {
          ...request.input, priorProposal: proposal ?? null, validationIssues: first.issues,
          ...(first.progress ? { verifiedProgress: first.progress } : {}),
        },
      });
    } catch (error) {
      if (error instanceof ModelSpendLimitError || first.value == null) throw error;
      record({ operation: request.schemaName, outcome: 'provider_unavailable' });
      return first.value;
    }
    const second = await validate(repaired, first.value);
    record({ operation: request.schemaName, outcome: second.issues?.length ? 'unresolved' : 'recovered' });
    return second.value ?? first.value;
  });
}
