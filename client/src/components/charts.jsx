// Small SVG chart kit used by reports and dashboard gadgets.
// Conventions: categorical colours in fixed order (never cycled; >8 categories fold into "Other"),
// thin marks with 4px rounded data-ends and 2px gaps, 2px lines, one y-axis, legend for 2+ series,
// a hover tooltip on every chart and a table view toggle.
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { tr, locale } from '../i18n.js';

export const CATEGORICAL = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const OTHER = '#8590a2';

const niceMax = (v) => {
  if (v <= 0) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / step;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * step;
};
const fmtDay = (iso) => new Date(iso).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });

export function Legend({ series }) {
  if (series.length < 2) return null;
  return (
    <div className="legend">
      {series.map((s) => <span key={s.key} className="legend-item"><span className="legend-swatch" style={{ background: s.color }} />{tr(s.label)}</span>)}
    </div>
  );
}

/** Wrapper adding the "table view" toggle every chart offers. */
export function ChartFrame({ table, children, legend }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <div className="chart">
      <div className="chart-bar">
        {legend ?? <span />}
        <button className="link-btn small" onClick={() => setAsTable(!asTable)}>{asTable ? tr("Chart") : tr("Table")}</button>
      </div>
      {asTable ? <div className="chart-table">{table}</div> : children}
    </div>
  );
}

function YAxis({ ticks, y, x0, x1 }) {
  return ticks.map((t) => (
    <g key={t}>
      <line x1={x0} x2={x1} y1={y(t)} y2={y(t)} className="grid" />
      <text x={x0 - 6} y={y(t)} className="axis-label" textAnchor="end" dominantBaseline="middle">{Math.round(t * 10) / 10}</text>
    </g>
  ));
}

const roundedBar = (x, yTop, w, yBase, r = 4) => {
  const h = yBase - yTop;
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x},${yBase} V${yTop + rr} Q${x},${yTop} ${x + rr},${yTop} H${x + w - rr} Q${x + w},${yTop} ${x + w},${yTop + rr} V${yBase} Z`;
};

/**
 * Bar chart over categories (usually time buckets). series: [{key,label,color}], data: [{label, [key]: value}]
 * stacked=true stacks series; otherwise bars are grouped.
 */
export function BarChart({ data, series, stacked = false, height = 200, unit = '' }) {
  const [hover, setHover] = useState(null);
  const W = 560, H = height, pad = { l: 34, r: 6, t: 10, b: 24 };
  const totals = data.map((d) => (stacked ? series.reduce((a, s) => a + (d[s.key] || 0), 0) : Math.max(...series.map((s) => d[s.key] || 0))));
  const top = niceMax(Math.max(0, ...totals));
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const gw = (W - pad.l - pad.r) / Math.max(1, data.length);
  const per = stacked ? 1 : series.length;
  const bw = Math.max(2, Math.min(24, (gw - 4) / per - 2));
  const every = Math.ceil(data.length / 8);
  const table = (
    <table className="table"><thead><tr><th>{tr("Period")}</th>{series.map((s) => <th key={s.key} className="num">{tr(s.label)}</th>)}</tr></thead>
      <tbody>{data.map((d, i) => <tr key={i}><td>{d.label}</td>{series.map((s) => <td key={s.key} className="num">{d[s.key]}</td>)}</tr>)}</tbody></table>
  );
  return (
    <ChartFrame table={table} legend={<Legend series={series} />}>
      <div className="chart-area">
        <svg viewBox={`0 0 ${W} ${H}`} role="img">
          <YAxis ticks={[0, top / 4, top / 2, (3 * top) / 4, top]} y={y} x0={pad.l} x1={W - pad.r} />
          {data.map((d, i) => {
            const gx = pad.l + gw * i;
            let acc = 0;
            return (
              <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={gx} y={pad.t} width={gw} height={H - pad.t - pad.b} className={`hit ${hover === i ? 'on' : ''}`} />
                {series.map((s, j) => {
                  const v = d[s.key] || 0;
                  if (stacked) {
                    const yb = y(acc) - (acc > 0 ? 2 : 0); // 2px surface gap between stacked segments
                    acc += v;
                    const isTop = series.slice(j + 1).every((n) => !(d[n.key] > 0));
                    const yt = y(acc);
                    if (v <= 0 || yb - yt <= 0) return null;
                    const x = gx + (gw - bw) / 2;
                    return isTop ? <path key={s.key} d={roundedBar(x, yt, bw, yb)} fill={s.color} /> : <rect key={s.key} x={x} y={yt} width={bw} height={yb - yt} fill={s.color} />;
                  }
                  const x = gx + (gw - per * (bw + 2)) / 2 + j * (bw + 2);
                  return <path key={s.key} d={roundedBar(x, y(v), bw, y(0))} fill={s.color} />;
                })}
                {i % every === 0 && <text x={gx + gw / 2} y={H - 6} className="axis-label" textAnchor="middle">{d.label}</text>}
              </g>
            );
          })}
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="baseline" />
        </svg>
        {hover != null && (
          <div className="tooltip" style={{ left: `${((pad.l + gw * (hover + 0.5)) / W) * 100}%` }}>
            <strong>{data[hover].label}</strong>
            {series.map((s) => <div key={s.key}><span className="legend-swatch" style={{ background: s.color }} />{tr(s.label)}: {data[hover][s.key]}{unit}</div>)}
          </div>
        )}
      </div>
    </ChartFrame>
  );
}

/** Multi-series line chart over time buckets with a crosshair tooltip. */
export function LineChart({ data, series, height = 200 }) {
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  const W = 560, H = height, pad = { l: 34, r: 10, t: 10, b: 24 };
  const top = niceMax(Math.max(0, ...data.flatMap((d) => series.map((s) => d[s.key] || 0))));
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const x = (i) => pad.l + (data.length <= 1 ? 0 : ((W - pad.l - pad.r) * i) / (data.length - 1));
  const every = Math.ceil(data.length / 8);
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(data.length - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (data.length - 1)))));
  };
  const table = (
    <table className="table"><thead><tr><th>{tr("Period")}</th>{series.map((s) => <th key={s.key} className="num">{tr(s.label)}</th>)}</tr></thead>
      <tbody>{data.map((d, i) => <tr key={i}><td>{d.label}</td>{series.map((s) => <td key={s.key} className="num">{d[s.key]}</td>)}</tr>)}</tbody></table>
  );
  return (
    <ChartFrame table={table} legend={<Legend series={series} />}>
      <div className="chart-area">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <YAxis ticks={[0, top / 4, top / 2, (3 * top) / 4, top]} y={y} x0={pad.l} x1={W - pad.r} />
          {data.map((d, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 6} className="axis-label" textAnchor="middle">{d.label}</text>)}
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="baseline" />
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={y(0)} className="crosshair" />}
          {series.map((s) => (
            <polyline key={s.key} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
              points={data.map((d, i) => `${x(i)},${y(d[s.key] || 0)}`).join(' ')} />
          ))}
          {hover != null && series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(data[hover][s.key] || 0)} r="4" fill={s.color} style={{ stroke: "var(--surface)" }} strokeWidth="2" />)}
        </svg>
        {hover != null && (
          <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <strong>{data[hover].label}</strong>
            {series.map((s) => <div key={s.key}><span className="legend-swatch" style={{ background: s.color }} />{tr(s.label)}: {data[hover][s.key]}</div>)}
          </div>
        )}
      </div>
    </ChartFrame>
  );
}

/** Donut chart (Jira's pie chart gadget). rows: [{key,label,count,jql}] — top 8 get colours, the rest fold into Other. */
export function DonutChart({ rows, total }) {
  const [hover, setHover] = useState(null);
  const slices = useMemo(() => {
    const sorted = [...rows].sort((a, b) => b.count - a.count);
    const top = sorted.slice(0, sorted.length > 8 ? 7 : 8).map((r, i) => ({ ...r, color: CATEGORICAL[i] }));
    const rest = sorted.slice(top.length);
    if (rest.length) top.push({ key: '__other', label: tr("Other ({0})", [rest.length]), count: rest.reduce((a, r) => a + r.count, 0), color: OTHER });
    return top;
  }, [rows]);
  const R = 70, r = 44, C = 80;
  let a0 = -Math.PI / 2;
  const arcs = slices.map((s) => {
    const a1 = a0 + (s.count / Math.max(1, total)) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad, ang) => `${C + rad * Math.cos(ang)},${C + rad * Math.sin(ang)}`;
    const d = slices.length === 1
      ? `M${C - R},${C} a${R},${R} 0 1,0 ${2 * R},0 a${R},${R} 0 1,0 ${-2 * R},0 M${C - r},${C} a${r},${r} 0 1,1 ${2 * r},0 a${r},${r} 0 1,1 ${-2 * r},0`
      : `M${p(R, a0)} A${R},${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large} 0 ${p(r, a0)} Z`;
    a0 = a1;
    return { ...s, d };
  });
  const table = (
    <table className="table"><thead><tr><th>{tr("Value")}</th><th className="num">{tr("Count")}</th><th className="num">%</th></tr></thead>
      <tbody>{rows.map((s) => <tr key={s.key}><td>{s.jql ? <Link to={`/issues?jql=${encodeURIComponent(s.jql)}`}>{tr(s.label)}</Link> : s.label}</td><td className="num">{s.count}</td><td className="num">{Math.round((s.count / Math.max(1, total)) * 100)}%</td></tr>)}</tbody></table>
  );
  if (!total) return <p className="muted small">{tr("No issues match this filter.")}</p>;
  return (
    <ChartFrame table={table}>
      <div className="donut-wrap">
        <svg viewBox="0 0 160 160" className="donut" role="img">
          {arcs.map((s, i) => (
            <path key={s.key} d={s.d} fill={s.color} style={{ stroke: "var(--surface)" }} strokeWidth="2" fillRule="evenodd"
              opacity={hover == null || hover === i ? 1 : 0.45} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
          ))}
          <text x={C} y={C - 4} textAnchor="middle" className="donut-total">{hover == null ? total : arcs[hover].count}</text>
          <text x={C} y={C + 14} textAnchor="middle" className="axis-label">{hover == null ? tr('issues') : `${Math.round((arcs[hover].count / total) * 100)}%`}</text>
        </svg>
        <ul className="donut-legend">
          {slices.map((s, i) => (
            <li key={s.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className={hover === i ? 'on' : ''}>
              <span className="legend-swatch" style={{ background: s.color }} />
              {s.jql ? <Link to={`/issues?jql=${encodeURIComponent(s.jql)}`} className="grow">{tr(s.label)}</Link> : <span className="grow">{tr(s.label)}</span>}
              <span className="num">{s.count}</span>
            </li>
          ))}
        </ul>
      </div>
    </ChartFrame>
  );
}

/** Jira-style burndown: remaining (step line) vs the guideline, over the sprint's time span. */
export function BurndownChart({ burndown, metric = 'points', height = 240 }) {
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  const W = 640, H = height, pad = { l: 36, r: 12, t: 12, b: 26 };
  const val = (e) => (metric === 'points' ? e.remaining : e.remainingIssues);
  const start = metric === 'points' ? burndown.startValue : burndown.startIssues;
  const t0 = Date.parse(burndown.startTime), t1 = Math.max(Date.parse(burndown.endTime), Date.parse(burndown.nowTime));
  const tNow = Date.parse(burndown.completeTime ?? burndown.nowTime);
  const pts = [{ t: t0, v: start, ev: null }, ...burndown.events.map((e) => ({ t: Date.parse(e.time), v: val(e), ev: e }))];
  const top = niceMax(Math.max(start, ...pts.map((p) => p.v)));
  const x = (t) => pad.l + ((W - pad.l - pad.r) * (t - t0)) / Math.max(1, t1 - t0);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  let d = `M${x(pts[0].t)},${y(pts[0].v)}`;
  for (let i = 1; i < pts.length; i++) d += ` H${x(pts[i].t)} V${y(pts[i].v)}`;
  d += ` H${x(tNow)}`;
  const days = [];
  for (let t = t0; t <= t1; t += 864e5) days.push(t);
  const every = Math.ceil(days.length / 8);
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    const t = t0 + (((e.clientX - r.left) / r.width) * W - pad.l) / (W - pad.l - pad.r) * (t1 - t0);
    if (t < t0 || t > tNow) return setHover(null);
    let idx = 0;
    for (let i = 0; i < pts.length; i++) if (pts[i].t <= t) idx = i;
    setHover({ t, idx });
  };
  const guideEnd = Date.parse(burndown.guideline[1].time);
  return (
    <div className="chart-area burndown">
      <div className="legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: CATEGORICAL[7] }} />{tr("Remaining")} {metric === 'points' ? tr("story points") : tr('issues')}</span>
        <span className="legend-item"><span className="legend-swatch legend-dash" />{tr("Guideline")}</span>
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Burndown chart")} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <YAxis ticks={[0, top / 4, top / 2, (3 * top) / 4, top]} y={y} x0={pad.l} x1={W - pad.r} />
        {days.map((t, i) => i % every === 0 && <text key={t} x={x(t)} y={H - 7} className="axis-label" textAnchor="middle">{fmtDay(new Date(t).toISOString())}</text>)}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="baseline" />
        <line x1={x(t0)} y1={y(start)} x2={x(guideEnd)} y2={y(0)} className="guideline" />
        {tNow < t1 && <line x1={x(tNow)} x2={x(tNow)} y1={pad.t} y2={y(0)} className="today" />}
        <path d={d} fill="none" stroke={CATEGORICAL[7]} strokeWidth="2" strokeLinejoin="round" />
        {pts.slice(1).map((p, i) => <circle key={i} cx={x(p.t)} cy={y(p.v)} r="3" fill={CATEGORICAL[7]} style={{ stroke: "var(--surface)" }} strokeWidth="1.5" />)}
        {hover && <line x1={x(hover.t)} x2={x(hover.t)} y1={pad.t} y2={y(0)} className="crosshair" />}
      </svg>
      {hover && (
        <div className="tooltip" style={{ left: `${(x(hover.t) / W) * 100}%` }}>
          <strong>{new Date(hover.t).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong>
          <div>{tr("Remaining:")} {pts[hover.idx].v}</div>
          {pts[hover.idx].ev && <div className="muted">{tr("Last:")} {pts[hover.idx].ev.key} · {pts[hover.idx].ev.detail}</div>}
        </div>
      )}
    </div>
  );
}

export { fmtDay, YAxis, niceMax };
