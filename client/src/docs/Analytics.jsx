// Docs analytics (page and space) and the space's blog.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BarChart3, Bell, BellOff, Copy, Heart, MessageSquare, PenLine, Rss } from 'lucide-react';
import { docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, Spinner, formatDate, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { useSpace } from './Space.jsx';
import { editPath, pagePath } from './lib.js';
import { tr, locale } from '../i18n.js';

const RANGES = [['7', tr("Last 7 days")], ['30', tr("Last 30 days")], ['90', tr("Last 90 days")], ['365', tr("Last year")]];
const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });

/**
 * Views per day as thin bars on one axis, with a tooltip per bar (views and readers that day) and the same numbers
 * in a table below for screen readers and anyone who wants them exact.
 */
export function ViewsChart({ daily, label = 'Views per day' }) {
  const [hover, setHover] = useState(null);
  const W = 640, H = 160, pad = { l: 28, r: 4, t: 10, b: 22 };
  const max = Math.max(1, ...daily.map((d) => d.views));
  const step = (W - pad.l - pad.r) / daily.length;
  const bar = Math.max(2, step - 2); // a 2px gap between bars
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const base = H - pad.b;
  const top = (x, v) => { // bar with 4px rounded top, square at the baseline
    const h = base - y(v);
    if (h <= 0) return '';
    const r = Math.min(4, bar / 2, h);
    return `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + bar - r} Q${x + bar},${base - h} ${x + bar},${base - h + r} V${base} Z`;
  };
  const h = hover != null ? daily[hover] : null;
  return (
    <figure className="views-chart">
      <div className="views-chart-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("{0}: {1} views over {2} days", [label, daily.reduce((s, d) => s + d.views, 0), daily.length])} preserveAspectRatio="none">
          <line x1={pad.l} x2={W - pad.r} y1={base} y2={base} className="vc-axis" />
          <line x1={pad.l} x2={W - pad.r} y1={y(max)} y2={y(max)} className="vc-grid" />
          <text x={pad.l - 6} y={y(max) + 4} textAnchor="end" className="vc-tick">{max}</text>
          <text x={pad.l - 6} y={base + 4} textAnchor="end" className="vc-tick">0</text>
          {daily.map((d, i) => {
            const x = pad.l + i * step + 1;
            return (
              <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={x - 1} y={pad.t} width={step} height={base - pad.t} className="vc-hit" />
                <path d={top(x, d.views)} className={`vc-bar${hover === i ? ' on' : ''}`} />
              </g>
            );
          })}
          <text x={pad.l} y={H - 4} className="vc-tick">{dayLabel(daily[0].day)}</text>
          <text x={W - pad.r} y={H - 4} textAnchor="end" className="vc-tick">{dayLabel(daily.at(-1).day)}</text>
        </svg>
        {h && (
          <div className="vc-tip" style={{ left: `${((pad.l + hover * step + step / 2) / W) * 100}%` }} role="status">
            <strong>{dayLabel(h.day)}</strong><span>{h.views} {tr("view")}{h.views === 1 ? '' : 's'}</span><span>{h.viewers} {tr("reader")}{h.viewers === 1 ? '' : 's'}</span>
          </div>
        )}
      </div>
      <details className="vc-table">
        <summary className="small muted">{tr("Show as a table")}</summary>
        <table className="table"><thead><tr><th>{tr("Day")}</th><th className="num">{tr("Views")}</th><th className="num">{tr("Readers")}</th></tr></thead>
          <tbody>{daily.filter((d) => d.views).map((d) => <tr key={d.day}><td>{dayLabel(d.day)}</td><td className="num">{d.views}</td><td className="num">{d.viewers}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}

/** Days before views were counted per day hold estimates (each person's earlier visits, on the day of their last). */
const EstimateNote = ({ d }) => (d.countedSince && d.daily[0]?.day < d.countedSince
  ? <p className="muted small">{tr("Days before")} {dayLabel(d.countedSince)} {tr("are estimates: views from before Trackr counted them per day are shown on the day each person last opened the page.")}</p>
  : null);
const Stat = ({ value, label }) => <div className="stat-tile"><div className="stat-value">{value}</div><div className="stat-label">{label}</div></div>;

/** A page's analytics, from its ••• menu. */
export function PageAnalyticsDialog({ page, onClose }) {
  const [days, setDays] = useState('30');
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { setD(null); docsApi.pageAnalytics(page.id, days).then(setD).catch(setError); }, [page.id, days]);
  return (
    <Modal title={tr("Analytics: {0}", [page.title])} onClose={onClose} width={720}>
      <div className="analytics">
        <div className="analytics-head">
          <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label={tr("Period")}>{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        </div>
        <ErrorBanner error={error} />
        {!d ? <Spinner /> : (<>
          <div className="stat-row">
            <Stat value={d.views} label="views" /><Stat value={d.viewers} label="readers" /><Stat value={d.edits} label="versions" /><Stat value={d.comments} label="comments" />
          </div>
          <ViewsChart daily={d.daily} />
          <EstimateNote d={d} />
          <p className="muted small">{tr("Since the page was created:")} {d.allTime.views} {tr("views by")} {d.allTime.viewers} {d.allTime.viewers === 1 ? 'person' : 'people'}{tr(". Opening the page counts; editing it doesn't.")}</p>
          {d.readers && (
            <>
              <h3>{tr("Who read it")}</h3>
              {d.readers.length ? (
                <ul className="reader-list">{d.readers.map((r) => (
                  <li key={r.user.accountId}><Avatar user={r.user} size={24} /> <span className="grow">{r.user.displayName}</span>
                    <span className="muted small">{r.views} {tr("view")}{r.views === 1 ? '' : 's'} {tr("· last")} {timeAgo(r.lastViewed)}</span></li>
                ))}</ul>
              ) : <p className="muted small">{tr("Nobody yet.")}</p>}
              <p className="muted small">{tr("Only people who can edit the page see who read it.")}</p>
            </>
          )}
        </>)}
      </div>
    </Modal>
  );
}

/** /wiki/spaces/:key/analytics: the space's reading over a period. */
export function SpaceAnalytics() {
  const { space } = useSpace();
  const [days, setDays] = useState('30');
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { setD(null); docsApi.spaceAnalytics(space.key, days).then(setD).catch(setError); }, [space.key, days]);
  return (
    <div className="page narrow analytics">
      <div className="page-head"><h1><BarChart3 size={22} /> {tr("Analytics")}</h1>
        <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label={tr("Period")}>{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
      </div>
      <ErrorBanner error={error} />
      {!d ? <Spinner /> : (<>
        <div className="stat-row">
          <Stat value={d.views} label="views" /><Stat value={d.viewers} label="readers" /><Stat value={d.created.pages} label={tr("new pages")} /><Stat value={d.created.posts} label={tr("new blog posts")} />
        </div>
        <ViewsChart daily={d.daily} label={tr("{0}: views per day", [space.name])} />
        <EstimateNote d={d} />
        <div className="analytics-grid">
          <section>
            <h2 className="section-title">{tr("Most read")}</h2>
            {d.topPages.length ? (
              <table className="table"><thead><tr><th>{tr("Page")}</th><th className="num">{tr("Views")}</th><th className="num">{tr("Readers")}</th></tr></thead>
                <tbody>{d.topPages.map((t) => (
                  <tr key={t.page.id}><td><Link to={t.page.type === 'blogpost' ? `/wiki/spaces/${space.key}/blog/${t.page.id}` : pagePath(space.key, t.page.id, t.page.title)}>{t.page.emoji} {t.page.title}</Link>{t.page.type === 'blogpost' && <span className="label-chip">{tr("blog")}</span>}</td>
                    <td className="num">{t.views}</td><td className="num">{t.viewers}</td></tr>
                ))}</tbody></table>
            ) : <p className="muted">{tr("No views in this period.")}</p>}
          </section>
          <section>
            <h2 className="section-title">{tr("Who wrote most")}</h2>
            {d.contributors.length ? (
              <ul className="reader-list">{d.contributors.map((c) => (
                <li key={c.user.accountId}><Avatar user={c.user} size={24} /> <span className="grow">{c.user.displayName}</span><span className="muted small">{c.edits} {tr("version")}{c.edits === 1 ? '' : 's'}</span></li>
              ))}</ul>
            ) : <p className="muted">{tr("No edits in this period.")}</p>}
          </section>
        </div>
        <p className="muted small">{tr("Counts only the pages you can read.")}</p>
      </>)}
    </div>
  );
}

/** /wiki/spaces/:key/blog: the space's posts, newest first. */
export function Blog() {
  const { space } = useSpace();
  const { toast } = useApp();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [feed, setFeed] = useState(null); // false: the dialog is open without an address yet; else the address
  useEffect(() => { docsApi.blog(space.key).then(setD).catch(setError); }, [space.key]);
  const follow = async () => {
    try {
      const r = await docsApi.followBlog(space.key, !d.following);
      setD({ ...d, following: r.following });
      toast(r.following ? tr("You'll get an email for each new post in {0}.", [space.name]) : tr("You no longer follow this blog."), 'success');
    } catch (e) { toast(e.message, 'error'); }
  };
  const write = async () => {
    try {
      const p = await docsApi.createPage({ spaceKey: space.key, kind: 'blogpost', status: 'draft' });
      nav(editPath(space.key, p.id));
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="page narrow blog">
      <div className="page-head"><h1>{tr("Blog")}</h1>
        <div className="btn-row" style={{ marginTop: 0 }}>
          {d && <button className="btn btn-subtle" onClick={follow} aria-pressed={d.following} title={tr("An email for each new post, without the space's page changes")}>{d.following ? <><BellOff size={15} /> {tr("Stop following")}</> : <><Bell size={15} /> {tr("Follow the blog")}</>}</button>}
          <button className="btn btn-subtle" onClick={() => setFeed(false)}><Rss size={15} /> {tr("Feed")}</button>
          {space.canEdit !== false && <button className="btn btn-primary" onClick={write}><PenLine size={15} /> {tr("Write a post")}</button>}
        </div>
      </div>
      {feed !== null && (
        <Modal title={tr("Read the blog in a feed reader")} onClose={() => setFeed(null)} width={560}>
          <div className="form">
            <p className="muted small">{tr("A private RSS address for your feed reader: it shows the posts you can read, and only reads. Making a new address stops your old one working (in this and every other space).")}</p>
            {feed ? (
              <div className="copy-field">
                <input readOnly value={feed} aria-label={tr("Feed address")} onFocus={(e) => e.target.select()} />
                <button type="button" className="btn" aria-label={tr("Copy the feed address")} onClick={() => { navigator.clipboard?.writeText(feed); toast(tr("Copied")); }}><Copy size={15} /></button>
              </div>
            ) : (
              <div><button className="btn btn-primary" onClick={async () => {
                try { const r = await docsApi.newFeedToken(); setFeed(r.blogFeed.replace('{SPACE}', space.key)); } catch (e) { toast(e.message, 'error'); }
              }}><Rss size={15} /> {tr("Make my feed address")}</button></div>
            )}
          </div>
        </Modal>
      )}
      <ErrorBanner error={error} />
      {!d ? <Spinner /> : (<>
        {d.drafts.length > 0 && (
          <section className="blog-drafts"><h2 className="section-title">{tr("Your drafts")}</h2>
            <ul className="doc-rows">{d.drafts.map((p) => <li key={p.id} className="doc-row"><Link to={editPath(space.key, p.id)}>{p.title || tr("Untitled post")}</Link><span className="muted small"> {tr("· edited")} {timeAgo(p.updated)}</span></li>)}</ul>
          </section>
        )}
        {d.posts.length === 0 ? (
          <div className="empty-state"><PenLine size={32} /><h2>{tr("No posts yet")}</h2><p className="muted">{tr("Posts are for news, release notes and weekly updates: dated, newest first, and kept out of the page tree.")}</p></div>
        ) : (
          <ol className="blog-list">{d.posts.map((p) => (
            <li key={p.id} className="blog-card">
              <div className="blog-meta"><Avatar user={p.createdBy} size={28} /><span><strong>{p.createdBy?.displayName}</strong><span className="muted small"> · {formatDate(p.created)}</span></span></div>
              <h2><Link to={`/wiki/spaces/${space.key}/blog/${p.id}`}>{p.emoji} {p.title}</Link></h2>
              <p className="muted">{p.excerpt}</p>
              <div className="blog-foot muted small"><Heart size={13} /> {p.likes.count} · <MessageSquare size={13} /> {p.commentCount} · {p.views} {tr("views")}</div>
            </li>
          ))}</ol>
        )}
      </>)}
    </div>
  );
}
