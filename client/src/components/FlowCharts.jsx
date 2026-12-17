import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CATEGORICAL, ChartFrame, Legend, YAxis, fmtDay } from './charts.jsx';
import { tr } from '../i18n.js';

/** A y-scale for counts: whole-number steps (1, 2, 5, 10, 20…), at most five of them. */
function countScale(max) {
  let step = 1;
  for (let k = 0; Math.ceil(Math.max(1, max) / step) > 5; k++) step = [1, 2, 5][(k + 1) % 3] * 10 ** Math.floor((k + 1) / 3);
  const top = Math.ceil(Math.max(1, max) / step) * step;
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
}

// To Do, In Progress, Done: the first three categorical slots, in that fixed order (checked for colour-blind
// separation in light and dark); each band is also named at its right end, so colour never carries identity alone.
export const FLOW_SERIES = [
  { key: 'done', get label() { return tr('Done'); }, color: CATEGORICAL[2] },
  { key: 'inprogress', get label() { return tr('In Progress'); }, color: CATEGORICAL[1] },
  { key: 'todo', get label() { return tr('To Do'); }, color: CATEGORICAL[0] },
];

/** Cumulative flow: issues per category at the end of each day, stacked with Done at the bottom. */
export function CumulativeFlowChart({ data, height = 260 }) {
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  const W = 720, H = height, pad = { l: 34, r: 92, t: 10, b: 24 };
  const n = data.days.length;
  const stacks = useMemo(() => data.days.map((_, i) => {
    let acc = 0;
    return Object.fromEntries(FLOW_SERIES.map((s) => { const lo = acc; acc += data.series[s.key][i]; return [s.key, [lo, acc]]; }));
  }), [data]);
  const { top, ticks } = countScale(Math.max(...stacks.map((s) => s.todo[1])));
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const x = (i) => pad.l + (n <= 1 ? 0 : ((W - pad.l - pad.r) * i) / (n - 1));
  const every = Math.ceil(n / 8);
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1)))));
  };
  const band = (key) => {
    const upper = stacks.map((s, i) => `${x(i)},${y(s[key][1])}`);
    const lower = stacks.map((s, i) => `${x(i)},${y(s[key][0])}`).reverse();
    return `M${upper.join(' L')} L${lower.join(' L')} Z`;
  };
  const last = stacks[n - 1];
  // labels at the right end, nudged apart so they never overlap
  const labels = FLOW_SERIES.map((s) => ({ ...s, y: y((last[s.key][0] + last[s.key][1]) / 2), value: data.series[s.key][n - 1] }));
  for (let i = 1; i < labels.length; i++) if (labels[i - 1].y - labels[i].y < 14) labels[i].y = labels[i - 1].y - 14;
  const table = (
    <table className="table"><thead><tr><th>{tr("Day")}</th>{FLOW_SERIES.slice().reverse().map((s) => <th key={s.key} className="num">{s.label}</th>)}</tr></thead>
      <tbody>{data.days.map((d, i) => <tr key={d}><td>{fmtDay(d)}</td>{FLOW_SERIES.slice().reverse().map((s) => <td key={s.key} className="num">{data.series[s.key][i]}</td>)}</tr>)}</tbody></table>
  );
  return (
    <ChartFrame table={table} legend={<Legend series={FLOW_SERIES.slice().reverse()} />}>
      <div className="chart-area chart-wide">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Cumulative flow diagram")} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <YAxis ticks={ticks} y={y} x0={pad.l} x1={W - pad.r} />
          {data.days.map((d, i) => i % every === 0 && <text key={d} x={x(i)} y={H - 6} className="axis-label" textAnchor="middle">{fmtDay(d)}</text>)}
          {FLOW_SERIES.map((s) => <path key={s.key} d={band(s.key)} fill={s.color} fillOpacity="0.85" className="flow-band" />)}
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="baseline" />
          {labels.map((l) => <text key={l.key} x={W - pad.r + 8} y={l.y} className="direct-label" dominantBaseline="middle">{l.label} {l.value}</text>)}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={y(0)} className="crosshair" />}
        </svg>
        {hover != null && (
          <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <strong>{fmtDay(data.days[hover])}</strong>
            {FLOW_SERIES.slice().reverse().map((s) => <div key={s.key}><span className="legend-swatch" style={{ background: s.color }} />{s.label}: {data.series[s.key][hover]}</div>)}
          </div>
        )}
      </div>
    </ChartFrame>
  );
}

/**
 * Control chart: one dot per resolved issue (when it was resolved, how many days it took), a rolling average, and
 * the median and 85th percentile as reference lines. `measure` is 'cycle' (first start of work → resolved) or 'lead'.
 */
export function ControlChart({ data, measure = 'cycle', height = 260 }) {
  const [hover, setHover] = useState(null);
  const W = 720, H = height, pad = { l: 40, r: 92, t: 12, b: 24 };
  const key = measure === 'lead' ? 'leadDays' : 'cycleDays';
  const st = data[measure];
  const t0 = Date.parse(data.from), t1 = Date.parse(data.to) + 864e5;
  const { top, ticks } = countScale(Math.max(...data.points.map((p) => p[key])));
  const x = (iso) => pad.l + ((W - pad.l - pad.r) * (Date.parse(iso) - t0)) / Math.max(1, t1 - t0);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  // rolling average over the 5 issues around each one
  const rolling = data.points.map((_, i) => {
    const w = data.points.slice(Math.max(0, i - 2), i + 3);
    return w.reduce((a, p) => a + p[key], 0) / w.length;
  });
  const months = [];
  for (let d = new Date(t0); d.getTime() < t1; d = new Date(d.getTime() + 7 * 864e5)) months.push(d.toISOString().slice(0, 10));
  const every = Math.ceil(months.length / 7);
  const refs = [[tr('Median'), st.median], ['85%', st.p85]].filter(([, v]) => v != null);
  if (refs.length === 2 && Math.abs(y(refs[0][1]) - y(refs[1][1])) < 14) refs[1].push(y(refs[0][1]) - 14);
  const table = (
    <table className="table"><thead><tr><th>{tr("Issue")}</th><th>{tr("Resolved")}</th><th className="num">{tr("Cycle (days)")}</th><th className="num">{tr("Lead (days)")}</th></tr></thead>
      <tbody>{data.points.map((p) => <tr key={p.key}><td><Link to={`/browse/${p.key}`}>{p.key}</Link> {p.summary}</td><td>{fmtDay(p.resolved)}</td><td className="num">{p.cycleDays}</td><td className="num">{p.leadDays}</td></tr>)}</tbody></table>
  );
  const dot = CATEGORICAL[0];
  const series = [{ key: 'issue', label: tr("Issue"), color: dot }, { key: 'avg', label: tr("Rolling average"), color: 'var(--text)' }];
  return (
    <ChartFrame table={table} legend={<Legend series={series} />}>
      <div className="chart-area chart-wide">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Control chart, {0} time", [measure])}>
          <YAxis ticks={ticks} y={y} x0={pad.l} x1={W - pad.r} />
          {months.map((d, i) => i % every === 0 && <text key={d} x={x(d)} y={H - 6} className="axis-label" textAnchor="middle">{fmtDay(d)}</text>)}
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="baseline" />
          {refs.map(([label, v, ly]) => (
            <g key={label}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="guideline" />
              <text x={W - pad.r + 8} y={ly ?? y(v)} className="direct-label" dominantBaseline="middle">{label} {v}d</text>
            </g>
          ))}
          {data.points.length > 2 && <polyline fill="none" className="rolling" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
            points={data.points.map((p, i) => `${x(p.resolved)},${y(rolling[i])}`).join(' ')} />}
          {data.points.map((p, i) => (
            <g key={p.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <circle cx={x(p.resolved)} cy={y(p[key])} r="12" className="hit-dot" />
              <circle cx={x(p.resolved)} cy={y(p[key])} r={hover === i ? 6 : 4.5} fill={dot} className="dot" />
            </g>
          ))}
        </svg>
        {hover != null && (
          <div className="tooltip" style={{ left: `${(x(data.points[hover].resolved) / W) * 100}%` }}>
            <strong>{data.points[hover].key}</strong> {data.points[hover].summary.length > 40 ? `${data.points[hover].summary.slice(0, 40)}…` : data.points[hover].summary}
            <div>{tr("Resolved")} {fmtDay(data.points[hover].resolved)}</div>
            <div>{tr("Cycle time:")} {data.points[hover].cycleDays} {tr("days · Lead time:")} {data.points[hover].leadDays} {tr("days")}</div>
          </div>
        )}
      </div>
    </ChartFrame>
  );
}
