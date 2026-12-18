import type { Model } from './model.ts';
import type { ParsedIntent, SalesScope } from './sales-intent.ts';
import type { Telemetry } from './telemetry/index.ts';

export type RoutingDecision = 'deterministic' | 'plan' | 'fallback';

const schema = {
  type: 'object', additionalProperties: false, required: ['route'],
  properties: { route: { type: 'string', enum: ['deterministic', 'plan'] } },
};

export async function reasonAboutCandidate(model: Model, query: string, candidate: ParsedIntent,
  previous: SalesScope | null | undefined, telemetry: Telemetry): Promise<RoutingDecision> {
  return telemetry.run('agent.route', async record => {
    try {
      const proposal = await model({
        schemaName: 'request_route', schema, timeoutMs: 6000, maxTokens: 120,
        instructions: [
          'Choose how to execute the current request. The candidate is a supported, already-grounded operation with its effective scope, including inherited filters and measures.',
          'Prefer deterministic whenever the candidate meets the explicit request. A missing currency filter means totals use USD equivalents across recorded currencies; a currency filter selects that recorded currency and reports its native amounts. Dates are UTC and until is exclusive.',
          'The metrics field specifies calculated answers. A preview or transaction-list operation includes matching count and a link to all matching deals. Trend analysis compares periods and reports revenue, deal count, average deal size, and changes by region. An unscoped seven-day trend satisfies a broad overview such as asking what is going on. Exploration queries and calculations are already executable analytical plans. In particular, group_change ranks percentage growth or improvement of a selected period (left query) relative to a baseline (right query), the default when the user does not specify absolute or unit changes, and minDeals with minDealsBy region enforces the regional sample across both periods; a validated plan with these fields handles a regional-sample ranking deterministically.',
          'Saved aliases and exact names are grounded. Multiple choices in a binding mean the operation can ask the user to choose the entity before running. Do not delegate just because a binding is ambiguous.',
          'Select plan only if a concrete requested operation, measure, comparison, or filter is absent from the effective candidate, or a different interpretation is necessary. Do not delegate for wording, optional extra explanation, implied follow-ups already resolved in the effective scope, or because a second model could also answer.',
          'Do not compute sales figures, invent an operation, authorize changes, or answer the user. Return only the routing decision.',
        ].join(' '),
        input: { query, candidate, priorScope: previous ? { filters: previous.filters, exploration: previous.exploration } : null },
      });
      const route = proposal && typeof proposal === 'object' && 'route' in proposal ? proposal.route : null;
      if (route === 'deterministic' || route === 'plan') {
        record({ decision: route, outcome: 'selected' });
        return route;
      }
      record({ decision: 'deterministic', outcome: 'invalid_response' });
    } catch {
      record({ decision: 'deterministic', outcome: 'unavailable' });
    }
    // The caller supplies only a previously supported and validated local candidate.
    return 'fallback';
  });
}
