const list = new Intl.ListFormat('en-US');
const monthAndYear = /^(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})$/;
const dealBound = /, (at least|at most) ([\d,.]+)( USD equivalent)? per deal$/;

function measureLabel(label: string) {
  const metrics = label.split(', ');
  const grouped = metrics.map(metric => /^(.*?) by (.+)$/.exec(metric));
  const dimension = grouped[0]?.[2];
  if (metrics.length === 1 || !dimension || !grouped.every(match => match?.[2] === dimension)) return label;
  return `${list.format(grouped.map((match, index) => index ? match![1].toLowerCase() : match![1]))} by ${dimension}`;
}

function periodLabel(periods: string[]) {
  const dates = periods.map(period => monthAndYear.exec(period));
  const year = dates[0]?.[2];
  if (periods.length > 1 && year && dates.every(date => date?.[2] === year)) {
    return `${list.format(dates.map(date => date![1]))} ${year}`;
  }
  return list.format(periods);
}

function scopeLabel(scopes: string[]) {
  const byBound = Map.groupBy(scopes, scope => scope.match(dealBound)?.[0] ?? '');
  const unbounded = byBound.get('');
  const bounds = [...byBound].filter(([bound]) => bound);
  if (unbounded && bounds.length === 1) {
    const [[bound, constrained]] = bounds;
    const [, operator, amount, currency] = dealBound.exec(bound)!;
    if (unbounded.length === constrained.length &&
        constrained.every(scope => unbounded.includes(scope.slice(0, -bound.length)))) {
      const limit = operator === 'at least' ? 'minimum' : 'maximum';
      const value = currency ? `$${amount} USD-equivalent` : amount;
      return `${periodLabel(unbounded)}, with and without a ${value} ${limit} per deal`;
    }
  }
  return periodLabel(scopes);
}

export function activityScope(interpretation: readonly string[] = []) {
  const groups = new Map<string, Set<string>>();
  for (const item of interpretation) {
    const match = /^(.*?) \((.+)\)$/.exec(item);
    const label = match?.[1] ?? item;
    const scopes = groups.get(label) ?? new Set<string>();
    if (match) scopes.add(match[2]);
    groups.set(label, scopes);
  }
  return [...groups].map(([label, scopes]) => ({
    label: measureLabel(label),
    detail: scopes.size ? scopeLabel([...scopes]) : '',
  }));
}

export function activityScopeText(interpretation?: readonly string[]) {
  return activityScope(interpretation).map(({ label, detail }) => detail ? `${label}. ${detail}` : label);
}
