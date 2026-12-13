export class ModelBudgetError extends Error {}

export function boundedChatModel(provider) {
  const started = [];
  let inFlight = 0;
  return async request => {
    const now = performance.now();
    while (started.length && started[0] <= now - 60_000) started.shift();
    if (inFlight >= 3 || started.length >= 30) throw new ModelBudgetError('Chat model budget is busy.');
    started.push(now);
    inFlight += 1;
    try {
      const deadline = request.schemaName === 'sales_filters' && request.input.explorationRequested ? 20_000 : 12_000;
      return await provider({
        ...request,
        timeoutMs: Math.min(request.timeoutMs ?? deadline, deadline),
        maxTokens: Math.min(request.maxTokens ?? 800, 1_800),
        chat: true,
      });
    } finally {
      inFlight -= 1;
    }
  };
}
