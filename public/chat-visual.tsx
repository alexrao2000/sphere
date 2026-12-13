import { useId, type CSSProperties } from 'react';
import type { ChatDiagram, ConnectedDiagram, DiagramLink, ChatVisual, ChatVisualPoint } from '../shared/chat-visual.ts';
import { ChartLine, formatChartValue } from './chart-plots.tsx';

type Display = (value: number, compact?: boolean) => string;

function PointValues({ points, display }: { points: ChatVisualPoint[]; display: Display }) {
  return <dl className="reply-visual-values">
    {points.map((point, index) => <div key={index}><dt>{point.label}</dt><dd>{display(point.value)}</dd></div>)}
  </dl>;
}

function BarVisual({ points, display }: { points: ChatVisualPoint[]; display: Display }) {
  const max = Math.max(1, ...points.map(point => point.value));
  return <dl className="reply-visual-values reply-visual-bars">
    {points.map((point, index) => <div key={index} style={{ '--bar-width': `${point.value / max * 100}%` } as CSSProperties}>
      <dt>{point.label}</dt><dd>{display(point.value)}</dd>
    </div>)}
  </dl>;
}

function LineVisual({ points, display }: { points: ChatVisualPoint[]; display: Display }) {
  const start = points[0].time!;
  const end = points.at(-1)!.time!;
  const max = Math.max(1, ...points.map(point => point.value));
  const coords = points.map(point => ({ x: end === start ? 500 : Math.round((point.time! - start) / (end - start) * 1000),
    y: Math.round((1 - point.value / max) * 1000) / 10 }));
  return <>
    <div className="reply-visual-line" aria-hidden="true">
      <span>{display(max, true)}</span><span>{display(0, true)}</span>
      <div className="reply-line-area">
        <ChartLine points={coords.map(({ x, y }) => `${x},${y}`).join(' ')} />
        {coords.map(({ x, y }, index) => <span key={index} className="line-point"
          style={{ insetInlineStart: `${x / 10}%`, '--height': `${100 - y}%` } as CSSProperties} />)}
      </div>
      <div className="reply-visual-period"><span>{points[0].label}</span><span>{points.length > 1 ? points.at(-1)!.label : ''}</span></div>
    </div>
    <details className="reply-visual-details"><summary className="ds-focus">Chart Values</summary><PointValues points={points} display={display} /></details>
  </>;
}

function GroupDiagram({ points, display }: { points: ChatVisualPoint[]; display: Display }) {
  const groups = Map.groupBy(points, point => point.group ?? '');
  return <ul className="reply-visual-tree" role="list">
    {[...groups].map(([group, children]) => <li key={group}><strong>{group}</strong><PointValues points={children} display={display} /></li>)}
  </ul>;
}

export function ReplyVisual({ visual }: { visual: ChatVisual }) {
  const caption = useId();
  const format = { metric: visual.currency ? 'revenue' as const : 'count' as const, displayCurrency: visual.currency ?? 'USD' };
  const display: Display = (value, compact) => formatChartValue(value, format, compact);
  const unit = visual.currency && (visual.usdEquivalent ? 'USD equivalent' : visual.currency);
  const meta = [visual.scope, unit, visual.truncated && 'Showing a subset of groups'].filter(Boolean).join(' · ');
  const Plot = visual.kind === 'line' ? LineVisual : visual.kind === 'tree' ? GroupDiagram : BarVisual;
  return <figure className="reply-visual" aria-labelledby={caption} data-visual={visual.kind}>
    <figcaption id={caption}>{visual.title}</figcaption>
    <p className="reply-visual-scope">{meta}</p>
    <Plot points={visual.points} display={display} />
  </figure>;
}

type DiagramRow = ConnectedDiagram['rows'][number];

function DiagramConnectors({ above, below, links }: { above: DiagramRow; below: DiagramRow; links: DiagramLink[] }) {
  const center = (index: number, count: number) => (index + .5) / count * 100;
  const paths = links.flatMap(link => {
    const from = above.findIndex(node => node.id === link.from);
    const to = below.findIndex(node => node.id === link.to);
    return from < 0 || to < 0 ? [] : [{ ...link, start: center(from, above.length), end: center(to, below.length) }];
  });
  const sources = new Set(paths.filter(path => path.both).map(path => path.start));
  const targets = new Set(paths.map(path => path.end));
  return <div className="reply-diagram-connectors" aria-hidden="true">
    <svg viewBox="0 0 100 24" preserveAspectRatio="none">
      {paths.map(({ from, to, start, end }) => <path key={`${from}:${to}`} vectorEffect="non-scaling-stroke"
        d={above.length === 1 || below.length === 1 ? `M ${start} 2 V 12 H ${end} V 22`
          : `M ${start} 2 C ${start} 14 ${end} 10 ${end} 22`} />)}
    </svg>
    {[...sources].map(x => <span className="reply-diagram-arrow is-up" key={`up-${x}`} style={{ left: `${x}%` }} />)}
    {[...targets].map(x => <span className="reply-diagram-arrow" key={x} style={{ left: `${x}%` }} />)}
  </div>;
}

export function ReplyDiagram({ diagram }: { diagram: ChatDiagram }) {
  const caption = useId();
  const rows: DiagramRow[] = 'rows' in diagram ? diagram.rows
    : diagram.steps.map((label, index) => [{ id: String(index), label, detail: null }]);
  const links = 'links' in diagram ? diagram.links
    : rows.slice(1).map(([node], index) => ({ from: rows[index][0].id, to: node.id, both: false }));
  const labels = new Map(rows.flat().map(node => [node.id, node.label]));
  return <figure className="reply-visual reply-diagram" aria-labelledby={caption} data-visual="flow">
    <figcaption id={caption}>{diagram.title}</figcaption>
    <div className="reply-diagram-flow" role="list">
      {rows.map((row, index) => <div className="reply-diagram-level" role="presentation" key={row[0].id}>
        {index > 0 && <DiagramConnectors above={rows[index - 1]} below={row} links={links} />}
        <div className="reply-diagram-row" role="presentation" style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}>
          {row.map(node => {
            const next = links.filter(link => link.from === node.id || (link.both && link.to === node.id))
              .map(link => labels.get(link.from === node.id ? link.to : link.from));
            return <div role="listitem" className="reply-diagram-node" key={node.id}
              aria-description={'rows' in diagram && next.length ? `Connects to ${next.join(', ')}.` : undefined}>
              <strong>{node.label}</strong>
              {node.detail && <span>{node.detail}</span>}
            </div>;
          })}
        </div>
      </div>)}
    </div>
  </figure>;
}
