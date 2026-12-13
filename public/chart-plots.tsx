import type { CSSProperties, ReactNode } from 'react';
import { dayMs } from '../shared/dates.ts';
import { chartDateRange, isTimeGroup, type ChartOptions, type chartData } from '../shared/chart-data.ts';
import { compactMoney, money } from './ui.ts';

export type ChartPoint = ReturnType<typeof chartData>[number];
export type ChartView = 'bar' | 'line' | 'pie' | 'scatter';
type PlotOptions = ChartOptions & { view: ChartView };
const colors = ['#405bc0', '#16858b', '#aa4b8d', '#b66a27', '#677fc3', '#527c55', '#7557a8', '#758095'];
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const ticks = [0, 1 / 3, 2 / 3, 1];
export const dateTick = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const dateDetail = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function formatChartValue(value: number, { metric, displayCurrency }: Pick<ChartOptions, 'metric' | 'displayCurrency'>, compact = false) {
  if (metric === 'count') return compact ? compactNumber.format(value) : value.toLocaleString('en-US');
  return compact ? compactMoney(value, displayCurrency) : money(value, displayCurrency, 2);
}

export function transactionCount(point: ChartPoint) {
  return `${point.count.toLocaleString('en-US')} ${point.count === 1 ? 'transaction' : 'transactions'}`;
}

function axisTop(points: ChartPoint[], metric: ChartOptions['metric'], valueOf = (point: ChartPoint) => point.value) {
  const max = points.reduce((scale, point) => Math.max(scale, valueOf(point)), 1);
  const magnitude = 10 ** Math.floor(Math.log10(max / 3));
  const step = metric === 'count' ? Math.max(1, magnitude) : magnitude;
  return Math.ceil(max / (3 * step)) * 3 * step;
}

export function ChartLine({ points }: { points: string }) {
  return <svg className="chart-line" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">
    <polyline points={points} fill="none" vectorEffect="non-scaling-stroke" />
  </svg>;
}

function PointButton({ point, display, index, extra, children }: {
  point: Pick<ChartPoint, 'label'>; display: string; index: number; extra: string; children?: ReactNode;
}) {
  return <button type="button" className={`chart-mark ds-focus ${extra}`} data-point={index}
    aria-label={`${point.label}, ${display}`} aria-pressed="false">{children}</button>;
}

function scatterDetails(point: ChartPoint, options: PlotOptions) {
  const amount = options.metric !== 'count' && `${formatChartValue(point.value, options)} ${options.metric === 'average' ? 'average deal' : 'revenue'}`;
  const date = point.date && dateDetail.format(Date.parse(point.date));
  return [date, amount, transactionCount(point)].filter(Boolean).join(' · ');
}

function scatterDates(points: ChartPoint[], asOf: string, { period, zoom }: PlotOptions) {
  const { from, until } = chartDateRange(asOf, period, zoom);
  const start = Date.parse(from ?? points[0].date ?? until);
  const days = Math.round((Date.parse(until) - start) / dayMs) - 1;
  const position = (offset: number) => days ? offset / days * 100 : 50;
  const daysOnAxis = [...new Set(ticks.map(tick => Math.round(tick * days)))];
  return {
    start, days,
    x: (point: ChartPoint) => position((Date.parse(point.date ?? until) - start) / dayMs),
    ticks: daysOnAxis.map(offset => [position(offset), dateTick.format(start + offset * dayMs)] as const),
  };
}

const zoomTip = { 'data-zoom-area': '', 'data-tooltip-above': 'activity-chart', 'data-tooltip': 'Drag to zoom in on dates' };
const axisStyle = (position: number) => ({ '--tick': `${position}%` } as CSSProperties);

function ScatterPlot({ points, options, asOf }: { points: ChartPoint[]; options: PlotOptions; asOf: string }) {
  const { metric, displayCurrency } = options;
  const dates = options.group === 'customer-day' ? scatterDates(points, asOf, options) : undefined;
  const xTop = axisTop(points, 'count', point => point.count);
  const axis = dates ?? {
    x: (point: ChartPoint) => point.count / xTop * 100,
    ticks: ticks.map(tick => [tick * 100, formatChartValue(tick * xTop, { ...options, metric: 'count' }, true)] as const),
  };
  const yTop = axisTop(points, metric);
  const titles = { count: 'Transactions', revenue: `Revenue (${displayCurrency})`, average: `Average Deal (${displayCurrency})` };

  return <div className="scatter-chart">
    <span className="scatter-y-title">{titles[metric]}</span>
    <div className="scatter-y-ticks" aria-hidden="true">{ticks.map(tick =>
      <span key={tick} style={axisStyle(tick * 100)}>{formatChartValue(tick * yTop, options, true)}</span>)}</div>
    <div className="scatter-area" {...(dates && { ...zoomTip, 'data-epoch': dates.start, 'data-days': dates.days })}>
      {points.map((point, index) => <div key={point.key} className="scatter-position"
        style={{ '--x': `${axis.x(point)}%`, '--y': `${point.value / yTop * 100}%` } as CSSProperties}>
        <PointButton point={point} display={scatterDetails(point, options)} index={index} extra="line-point scatter-point" />
      </div>)}
    </div>
    <div className="scatter-x-ticks" aria-hidden="true">{axis.ticks.map(([position, label]) =>
      <span key={position} data-axis-edge={position === 0 ? 'start' : position === 100 ? 'end' : undefined} style={axisStyle(position)}>{label}</span>)}</div>
    <span className="scatter-x-title">{dates ? 'Date (UTC)' : 'Transactions'}</span>
  </div>;
}

function TrendPlot({ points, options }: { points: ChartPoint[]; options: PlotOptions }) {
  const { metric, view, group } = options;
  const top = axisTop(points, metric);
  const line = view === 'line';
  const pointsOnLine = line ? points.map((point, index) =>
    `${(index + .5) * 1000 / points.length},${100 - point.value / top * 100}`).join(' ') : '';
  const labelWidth = isTimeGroup(group) ? 40 : group === 'customer' ? 140 : 87;

  return <div className="chart-overflow">
    <div className="chart-grid" style={{ '--columns': points.length, '--label-width': `${labelWidth}px` } as CSSProperties}>
      <div className="chart-axis" aria-hidden="true">{[1, 2 / 3, 1 / 3, 0].map(fraction =>
        <span key={fraction}>{formatChartValue(fraction * top, options, true)}</span>)}</div>
      <div className={`chart-columns${line ? ' line-chart' : ''}`} {...(isTimeGroup(group) && zoomTip)}>
        {line && <ChartLine points={pointsOnLine} />}
        {points.map((point, index) => <div key={point.key} className="chart-column">
          <div className="mark-area" style={{ '--height': `${point.value / top * 100}%` } as CSSProperties}>
            <PointButton point={point} display={formatChartValue(point.value, options)} index={index} extra={line ? 'line-point' : 'bar-point'} />
          </div>
          <span className="chart-label" title={point.label}>{point.label}</span>
        </div>)}
      </div>
    </div>
  </div>;
}

function PiePlot({ points, options }: { points: ChartPoint[]; options: PlotOptions }) {
  const ranked = points.map((point, index) => ({ ...point, index })).filter(point => point.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = ranked.reduce((sum, point) => sum + point.value, 0);
  if (!total) return <p className="chart-empty">No values to break down.</p>;
  const slices: Array<{ label: string; value: number; index?: number }> = ranked.length <= colors.length ? ranked : [
    ...ranked.slice(0, colors.length - 1),
    { label: 'Other', value: ranked.slice(colors.length - 1).reduce((sum, point) => sum + point.value, 0) },
  ];
  const polar = (angle: number) => `${50 + 48 * Math.sin(angle)} ${50 - 48 * Math.cos(angle)}`;
  let start = 0;
  const wedges = slices.map(({ index, value }, order) => {
    const angle = value / total * 2 * Math.PI;
    const end = start + angle;
    const d = `M 50 50 L ${polar(start)} A 48 48 0 ${angle > Math.PI ? 1 : 0} 1 ${polar(end)} Z`;
    start = end;
    return value === total
      ? <circle key={order} cx="50" cy="50" r="48" fill={colors[order]} data-point={index} />
      : <path key={order} d={d} fill={colors[order]} data-point={index} />;
  });
  return <div className="pie-chart">
    <svg className="pie-slices" viewBox="0 0 100 100" aria-hidden="true"><g>{wedges}</g></svg>
    <div className="pie-legend" role="group" aria-label={`Share of ${options.metric === 'count' ? 'transactions' : 'revenue'}`}>
      {slices.map((point, order) => {
        const value = formatChartValue(point.value, options);
        const share = percent.format(point.value / total);
        const label = <><i style={{ '--slice': colors[order] } as CSSProperties} />
          <span className="pie-label">{point.label}</span><span className="pie-share">{share}</span></>;
        return point.index === undefined
          ? <div key={order} className="pie-key ds-focus" tabIndex={0} title={value}>{label}</div>
          : <PointButton key={order} point={point} display={`${value}, ${share}`} index={point.index} extra="pie-key">{label}</PointButton>;
      })}
    </div>
  </div>;
}

export function ChartPlot({ points, options, asOf }: { points: ChartPoint[]; options: PlotOptions; asOf: string }) {
  if (!points.length) return <p className="chart-empty">No transactions in this view.</p>;
  if (options.view === 'pie') return <PiePlot points={points} options={options} />;
  if (options.view === 'scatter') return <ScatterPlot points={points} options={options} asOf={asOf} />;
  return <TrendPlot points={points} options={options} />;
}
