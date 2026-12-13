import { rates, type Currency } from './money.ts';

export const chatVisualKinds = ['bar', 'line', 'tree'] as const;
export type ChatVisualKind = (typeof chatVisualKinds)[number];

export type ChatVisualPoint = { label: string; value: number; group?: string; time?: number };
export type ChatVisual = {
  kind: ChatVisualKind;
  title: string;
  scope: string;
  currency?: Currency;
  usdEquivalent?: boolean;
  truncated?: boolean;
  points: ChatVisualPoint[];
};

export function isChatVisual(input: unknown): input is ChatVisual {
  if (!input || typeof input !== 'object') return false;
  const visual = input as Partial<ChatVisual>;
  return chatVisualKinds.some(kind => kind === visual.kind) && typeof visual.title === 'string' &&
    typeof visual.scope === 'string' && (visual.currency === undefined || (typeof visual.currency === 'string' && Object.hasOwn(rates, visual.currency))) &&
    Array.isArray(visual.points) && visual.points.length > 0 && visual.points.length <= 10 && visual.points.every(point =>
      point && typeof point.label === 'string' && Number.isFinite(point.value) && point.value >= 0 &&
      (point.group === undefined || typeof point.group === 'string') &&
      (visual.kind !== 'line' || Number.isFinite(point.time)));
}

type DiagramStep = { id: string; label: string; detail: string | null };
export type DiagramLink = { from: string; to: string; both: boolean };
export type ConnectedDiagram = { title: string; rows: DiagramStep[][]; links: DiagramLink[] };
export type ChatDiagram = ConnectedDiagram | { title: string; steps: string[] };

const boundedText = (text: unknown, length: number): text is string =>
  typeof text === 'string' && text.length <= length && Boolean(text.trim());

function isConnectedDiagram(diagram: Partial<ConnectedDiagram>): diagram is ConnectedDiagram {
  const { rows, links } = diagram;
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 6 ||
      !Array.isArray(links) || links.length === 0 || links.length > 16) return false;

  const levels = new Map<string, number>();
  for (const [level, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length < 1 || row.length > 3) return false;
    for (const step of row) {
      if (!step || !boundedText(step.id, 24) || !/^[a-z][a-z0-9_-]*$/.test(step.id) || levels.has(step.id) ||
          !boundedText(step.label, 48) || (step.detail !== null && !boundedText(step.detail, 120))) return false;
      levels.set(step.id, level);
    }
  }
  if (levels.size > 12) return false;

  const pairs = new Set<string>();
  const connected = new Set<string>();
  for (const link of links) {
    if (!link || typeof link.both !== 'boolean') return false;
    const from = levels.get(link.from);
    const to = levels.get(link.to);
    if (from === undefined || to !== from + 1) return false;
    const pair = `${link.from}:${link.to}`;
    if (pairs.has(pair)) return false;
    pairs.add(pair);
    connected.add(link.from).add(link.to);
  }
  return connected.size === levels.size;
}

export function isChatDiagram(input: unknown): input is ChatDiagram {
  if (!input || typeof input !== 'object') return false;
  const diagram = input as Partial<ConnectedDiagram & { steps: string[] }>;
  if (!boundedText(diagram.title, 72)) return false;
  if ('rows' in diagram || 'links' in diagram) return isConnectedDiagram(diagram);
  return Array.isArray(diagram.steps) && diagram.steps.length >= 2 && diagram.steps.length <= 6 &&
    diagram.steps.every(step => boundedText(step, 160));
}

export function asksForDiagram(text: string) {
  const diagram = /\b(?:diagram|flowchart|flow[ -]chart)\b/i;
  const formatRequest = /^(?:please )?(?:a |the )?(?:diagram|flowchart|flow[ -]chart)\b|\b(?:draw|show|make|create|add|include|sketch|give|provide|need|want|with|as|into|using|like)\b/i;
  return diagram.test(text) && formatRequest.test(text) &&
    !/\b(?:no|without|skip the) (?:a |the |any )?(?:diagram|flowchart|flow[ -]chart)\b/i.test(text);
}
