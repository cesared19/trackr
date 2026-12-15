/**
 * JQL (query language) → SQL compiler.
 *
 * Supports:
 *   project = WEB AND status in ("To Do", "In Progress") ORDER BY priority DESC, created
 *   assignee = currentUser() AND sprint in openSprints()
 *   text ~ "login" OR labels = backend
 *   created >= -7d AND resolution = Unresolved
 *   assignee is EMPTY AND NOT type = Epic
 *
 * Operators: =  !=  ~  !~  >  >=  <  <=  IN  NOT IN  IS  IS NOT
 * Keywords:  AND  OR  NOT  ORDER BY  ASC  DESC  EMPTY  NULL
 * Functions: currentUser() now() startOfDay() endOfDay() startOfWeek() endOfWeek()
 *            startOfMonth() endOfMonth() openSprints() futureSprints() closedSprints()
 */
import { HttpError, db } from './db.js';
import { parseDuration, DEFAULT_SEVERITIES, CUSTOM_BASE } from './fields.js';
import { browseSql, issueSeenSql, USER_GROUPS } from './permissions.js';

export class JqlError extends HttpError {
  constructor(msg) { super(400, `Error in the JQL query: ${msg}`); }
}

// ---------- Tokenizer ----------
function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new JqlError('unterminated string');
      tokens.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['!=', '>=', '<=', '!~'].includes(two)) { tokens.push({ t: 'op', v: two }); i += 2; continue; }
    if ('=<>~'.includes(c)) { tokens.push({ t: 'op', v: c }); i++; continue; }
    if ('(),'.includes(c)) { tokens.push({ t: c }); i++; continue; }
    const m = /^[^\s"'(),=!<>~]+/.exec(src.slice(i));
    if (!m) throw new JqlError(`unexpected character '${c}'`);
    tokens.push({ t: 'word', v: m[0] });
    i += m[0].length;
  }
  return tokens;
}

// ---------- Parser (recursive descent → AST) ----------
function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isWord = (w, tk = peek()) => tk?.t === 'word' && tk.v.toUpperCase() === w;
  const expect = (t) => {
    const tk = toks[p++];
    if (!tk || tk.t !== t) throw new JqlError(`expected '${t}'${tk ? ` but found '${tk.v ?? tk.t}'` : ' at end of query'}`);
    return tk;
  };

  function orExpr() {
    let left = andExpr();
    while (isWord('OR')) { p++; left = { op: 'OR', left, right: andExpr() }; }
    return left;
  }
  function andExpr() {
    let left = notExpr();
    while (isWord('AND')) { p++; left = { op: 'AND', left, right: notExpr() }; }
    return left;
  }
  function notExpr() {
    if (isWord('NOT')) { p++; return { op: 'NOT', expr: notExpr() }; }
    if (peek()?.t === '(') { p++; const e = orExpr(); expect(')'); return e; }
    return clause();
  }
  function value() {
    const tk = toks[p++];
    if (!tk) throw new JqlError('expected a value at end of query');
    if (tk.t === 'str') return { kind: 'lit', v: tk.v };
    if (tk.t !== 'word') throw new JqlError(`expected a value but found '${tk.v ?? tk.t}'`);
    if (peek()?.t === '(') {
      p++;
      const args = [];
      while (peek() && peek().t !== ')') { args.push(value()); if (peek()?.t === ',') p++; }
      expect(')');
      return { kind: 'fn', name: tk.v.toLowerCase(), args };
    }
    const u = tk.v.toUpperCase();
    if (u === 'EMPTY' || u === 'NULL') return { kind: 'empty' };
    return { kind: 'lit', v: tk.v };
  }
  function clause() {
    const f = toks[p++];
    if (!f || (f.t !== 'word' && f.t !== 'str')) throw new JqlError('expected a field name');
    let op;
    const tk = peek();
    if (tk?.t === 'op') { op = tk.v; p++; }
    else if (isWord('IN')) { op = 'IN'; p++; }
    else if (isWord('NOT') && isWord('IN', toks[p + 1])) { op = 'NOT IN'; p += 2; }
    else if (isWord('IS')) {
      p++;
      if (isWord('NOT')) { p++; op = 'IS NOT'; } else op = 'IS';
    } else throw new JqlError(`expected an operator after '${f.v}'`);

    let val;
    if (op === 'IN' || op === 'NOT IN') {
      if (peek()?.t === '(') {
        p++;
        const list = [];
        while (peek() && peek().t !== ')') { list.push(value()); if (peek()?.t === ',') p++; }
        expect(')');
        val = { kind: 'list', items: list };
      } else val = value(); // e.g. sprint in openSprints()
    } else val = value();
    return { field: f.v, op, val };
  }

  let where = null;
  if (toks.length && !(isWord('ORDER') && isWord('BY', toks[p + 1]))) where = orExpr();
  const order = [];
  if (isWord('ORDER')) {
    p++;
    if (!isWord('BY')) throw new JqlError("expected 'BY' after 'ORDER'");
    p++;
    do {
      if (peek()?.t === ',') p++;
      const f = toks[p++];
      if (!f || (f.t !== 'word' && f.t !== 'str')) throw new JqlError('expected a field after ORDER BY');
      let dir = null;
      if (isWord('ASC') || isWord('DESC')) dir = toks[p++].v.toUpperCase();
      order.push({ field: f.v, dir });
    } while (peek()?.t === ',');
  }
  if (p < toks.length) throw new JqlError(`unexpected '${toks[p].v ?? toks[p].t}'`);
  return { where, order };
}

// ---------- Compiler (AST → SQL) ----------
// Issue type ids in the order of issues.js ISSUE_TYPES (1 = Epic ... 5 = Subtask)
const TYPE_IDS = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
const PRIORITY_ORDER = `CASE i.priority WHEN 'Highest' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 WHEN 'Low' THEN 4 ELSE 5 END`;
const CATEGORY_ALIASES = { 'to do': 'todo', todo: 'todo', new: 'todo', 'in progress': 'inprogress', inprogress: 'inprogress', indeterminate: 'inprogress', done: 'done', complete: 'done' };

const FIELD_ALIASES = {
  filter: 'filter', request: 'filter', savedfilter: 'filter', searchrequest: 'filter',
  project: 'project', key: 'key', issuekey: 'key', id: 'key', summary: 'summary', description: 'description',
  text: 'text', status: 'status', statuscategory: 'statuscategory', priority: 'priority',
  type: 'type', issuetype: 'type', assignee: 'assignee', reporter: 'reporter', labels: 'labels', label: 'labels',
  sprint: 'sprint', parent: 'parent', 'epic link': 'parent', epic: 'parent',
  'story points': 'storypoints', storypoints: 'storypoints', 'story point estimate': 'storypoints', points: 'storypoints',
  created: 'created', createddate: 'created', updated: 'updated', updateddate: 'updated',
  resolved: 'resolved', resolutiondate: 'resolved', due: 'due', duedate: 'due', resolution: 'resolution',
  watcher: 'watcher', rank: 'rank',
  // Jira Cloud custom field ids that Trackr maps to built-in fields (see jira3.js)
  customfield_10016: 'storypoints', 'cf[10016]': 'storypoints', customfield_10020: 'sprint', 'cf[10020]': 'sprint',
  component: 'component', components: 'component', fixversion: 'fixversion', fixversions: 'fixversion',
  affectedversion: 'affectedversion', affectsversion: 'affectedversion', 'affects version': 'affectedversion', 'fix version': 'fixversion',
  severity: 'severity', customfield_10200: 'severity', 'cf[10200]': 'severity',
  environment: 'environment', startdate: 'startdate', 'start date': 'startdate', level: 'level', 'security level': 'level',
  flagged: 'flagged', customfield_10021: 'flagged', 'cf[10021]': 'flagged',
  originalestimate: 'originalestimate', timeoriginalestimate: 'originalestimate', 'original estimate': 'originalestimate',
  remainingestimate: 'remainingestimate', timeestimate: 'remainingestimate', 'remaining estimate': 'remainingestimate',
  timespent: 'timespent', 'time spent': 'timespent', issue: 'key',
  issuelinktype: 'issuelinktype', 'issue link type': 'issuelinktype',
};

/** A project's own field: "customfield_20003", "cf[20003]" or its name (any project with a field of that name). */
function customFieldsFor(name) {
  const m = /^(?:customfield_|cf\[)(\d+)\]?$/i.exec(name);
  if (m) return db.prepare('SELECT * FROM custom_fields WHERE id = ?').all(Number(m[1]) - CUSTOM_BASE);
  return db.prepare('SELECT * FROM custom_fields WHERE name = ? COLLATE NOCASE').all(name);
}

function dateValue(v, fn) {
  const d = new Date();
  if (fn) {
    const sod = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    switch (fn) {
      case 'now': return d.toISOString();
      case 'startofday': return sod.toISOString();
      case 'endofday': return new Date(sod.getTime() + 86400000 - 1).toISOString();
      case 'startofweek': return new Date(sod.getTime() - sod.getDay() * 86400000).toISOString();
      case 'endofweek': return new Date(sod.getTime() + (7 - sod.getDay()) * 86400000 - 1).toISOString();
      case 'startofmonth': return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
      case 'endofmonth': return new Date(new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1).toISOString();
      default: throw new JqlError(`unsupported date function ${fn}()`);
    }
  }
  const rel = /^([+-]?)(\d+)([mhdw])$/i.exec(v);
  if (rel) {
    const mult = { m: 60e3, h: 3600e3, d: 86400e3, w: 7 * 86400e3 }[rel[3].toLowerCase()];
    return new Date(d.getTime() + (rel[1] === '-' ? -1 : 1) * Number(rel[2]) * mult).toISOString();
  }
  if (/^\d{4}[-/]\d{2}[-/]\d{2}( \d{2}:\d{2})?$/.test(v)) return new Date(v.replace(/\//g, '-').replace(' ', 'T') + (v.length > 10 ? ':00' : 'T00:00:00')).toISOString();
  throw new JqlError(`invalid date '${v}'. Use "yyyy-mm-dd", "yyyy-mm-dd hh:mm" or a relative value like -7d`);
}

// With currentUserId the results are limited to the projects that person may see (permissions.js); pass
// unrestricted for searches that aren't a person's own, such as webhooks an administrator set up.
export function compileJql(src, { currentUserId, unrestricted = false, depth = 0 } = {}) {
  const { where, order } = parse(String(src ?? '').trim());
  const params = [];
  const P = (v) => { params.push(v); return '?'; };

  const userVal = (v) => {
    if (v.kind === 'fn') {
      if (v.name === 'currentuser') return P(currentUserId ?? -1);
      // membersOf("Platform team"): everyone in the org, team or group, including the teams and groups inside it
      if (v.name === 'membersof') {
        const ref = v.args[0]?.v;
        if (ref == null) throw new JqlError('membersOf() needs the name of a group');
        const g = db.prepare('SELECT id FROM groups WHERE name = ? COLLATE NOCASE OR CAST(id AS TEXT) = ? ORDER BY id LIMIT 1').get(String(ref), String(ref));
        if (!g) throw new JqlError(`the group '${ref}' doesn't exist`);
        const ids = db.prepare(`WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT x.id FROM groups x JOIN sub ON x.parent_id = sub.id)
          SELECT DISTINCT user_id FROM group_members WHERE group_id IN sub`).all(g.id).map((r) => r.user_id);
        return ids.length ? ids.map((id) => P(id)).join(', ') : 'NULL';
      }
      throw new JqlError(`function ${v.name}() is not valid for user fields`);
    }
    return `(SELECT id FROM users WHERE lower(email) = lower(${P(v.v)}) OR lower(display_name) = lower(${P(v.v)}) OR CAST(id AS TEXT) = ${P(v.v)})`;
  };

  function listOf(val) {
    if (val.kind === 'list') return val.items;
    return [val];
  }

  function compileClause({ field, op, val }) {
    const f = FIELD_ALIASES[field.toLowerCase()];
    if (!f) {
      const defs = customFieldsFor(field);
      if (!defs.length) throw new JqlError(`field '${field}' does not exist`);
      return `(${defs.map((d) => customClause(d, op, val)).join(' OR ')})`;
    }
    const neg = op === '!=' || op === 'NOT IN' || op === 'IS NOT' || op === '!~';

    // filter = "My open bugs" / filter in (12, 13): the issues a saved filter finds (one the person may see)
    if (f === 'filter') {
      if (!['=', '!=', 'IN', 'NOT IN'].includes(op)) throw new JqlError(`'${op}' can't be used with filter`);
      if (depth > 4) throw new JqlError('saved filters refer to each other too deeply');
      const viewer = currentUserId != null ? db.prepare('SELECT * FROM users WHERE id = ?').get(currentUserId) : null;
      const parts = listOf(val).map((v) => {
        if (v.kind === 'fn') throw new JqlError(`function ${v.name}() is not valid for filter`);
        const seen = browseSql(viewer, 's.project_id');
        const sf = db.prepare(`SELECT f.* FROM filters f WHERE (f.id = ? OR f.name = ? COLLATE NOCASE)
          AND (? IS NULL OR f.owner_id = ? OR ${viewer?.is_guest ? '0' : 'f.shared = 1'} OR EXISTS (SELECT 1 FROM filter_shares s WHERE s.filter_id = f.id
            AND ((s.type = 'user' AND s.user_id = ?) OR (s.type = 'group' AND s.group_id IN (${USER_GROUPS})) OR (s.type = 'project' AND ${seen.sql}))))
          ORDER BY (f.owner_id = ?) DESC, f.id LIMIT 1`)
          .get(Number(v.v) || -1, String(v.v), currentUserId ?? null, currentUserId ?? -1, currentUserId ?? -1, currentUserId ?? -1, ...seen.params, currentUserId ?? -1);
        if (!sf) throw new JqlError(`the saved filter '${v.v}' doesn't exist or isn't shared with you`);
        const sub = compileJql(sf.jql, { currentUserId, unrestricted: true, depth: depth + 1 });
        params.push(...sub.params);
        return `i.id IN (SELECT i.id FROM issues i WHERE ${sub.where})`;
      });
      const any = `(${parts.join(' OR ')})`;
      return neg ? `NOT ${any}` : any;
    }

    // IS EMPTY / IS NOT EMPTY
    if (op === 'IS' || op === 'IS NOT' || val.kind === 'empty') {
      if (val.kind !== 'empty') throw new JqlError(`'${op}' must be followed by EMPTY`);
      const col = {
        assignee: 'i.assignee_id', reporter: 'i.reporter_id', sprint: 'i.sprint_id', parent: 'i.parent_id',
        storypoints: 'i.story_points', due: 'i.due_date', resolution: 'i.resolution', resolved: 'i.resolved_at',
        description: "NULLIF(i.description, '')",
      }[f];
      if (f === 'labels') return `${neg ? '' : 'NOT '}EXISTS (SELECT 1 FROM json_each(i.labels))`;
      if (f === 'component') return `${neg ? '' : 'NOT '}EXISTS (SELECT 1 FROM issue_components x WHERE x.issue_id = i.id)`;
      if (f === 'fixversion' || f === 'affectedversion') return `${neg ? '' : 'NOT '}EXISTS (SELECT 1 FROM issue_versions x WHERE x.issue_id = i.id AND x.kind = '${f === 'fixversion' ? 'fix' : 'affects'}')`;
      if (f === 'issuelinktype') return `${neg ? '' : 'NOT '}EXISTS (SELECT 1 FROM issue_links x WHERE x.source_id = i.id OR x.target_id = i.id)`;
      if (f === 'flagged') return `i.flagged = ${neg ? 1 : 0}`;
      if (f === 'environment') return neg ? "i.environment != ''" : "i.environment = ''";
      const extra = { level: 'i.security_level_id', severity: 'i.severity', startdate: 'i.start_date', originalestimate: 'i.original_estimate', remainingestimate: 'i.remaining_estimate', timespent: 'i.time_spent' }[f];
      if (extra) return `${extra} IS ${neg ? 'NOT ' : ''}NULL`;
      if (!col) throw new JqlError(`field '${field}' cannot be EMPTY`);
      return `${col} IS ${neg ? 'NOT ' : ''}NULL`;
    }

    if (op === '~' || op === '!~') {
      if (val.kind !== 'lit') throw new JqlError(`'~' requires a text value`);
      const term = `%${val.v.replace(/[%_\\]/g, (m) => '\\' + m).replace(/\*/g, '%')}%`;
      const like = (c) => `${c} LIKE ${P(term)} ESCAPE '\\'`;
      let expr;
      if (f === 'summary') expr = like('i.summary');
      else if (f === 'description') expr = like('i.description');
      else if (f === 'environment') expr = like('i.environment');
      else if (f === 'text') expr = `(${like('i.summary')} OR ${like('i.description')} OR ${like('i.key')} OR EXISTS (SELECT 1 FROM comments c WHERE c.issue_id = i.id AND ${like('c.body')}))`;
      else throw new JqlError(`'~' is not supported for field '${field}'`);
      return neg ? `NOT ${expr}` : expr;
    }

    const range = ['>', '>=', '<', '<='].includes(op);
    const items = listOf(val);
    const multi = op === 'IN' || op === 'NOT IN';
    if (!multi && items.length !== 1) throw new JqlError(`'${op}' expects a single value`);

    const eqIn = (colExpr, mapItem) => {
      const parts = items.map(mapItem);
      const inner = parts.length === 1 && !multi && !items.some((it) => it.name === 'membersof') ? `${colExpr} = ${parts[0]}` : `${colExpr} IN (${parts.join(', ')})`;
      return neg ? `(${colExpr} IS NULL OR NOT (${inner}))` : inner;
    };
    const lit = (it) => {
      if (it.kind !== 'lit') throw new JqlError(`function ${it.name}() is not valid for '${field}'`);
      return it.v;
    };

    switch (f) {
      case 'project':
        return eqIn('i.project_id', (it) => `(SELECT id FROM projects WHERE key = upper(${P(lit(it))}) OR lower(name) = lower(${P(lit(it))}) OR CAST(id AS TEXT) = ${P(lit(it))})`);
      case 'key': {
        if (items.some((it) => it.kind === 'fn')) {
          // issue in linkedIssues(KEY) / linkedIssues(KEY, "blocks")
          const conds = items.map((it) => {
            if (it.kind !== 'fn' || it.name !== 'linkedissues') throw new JqlError(`function ${it.name}() is not valid for issue`);
            const [ref, kind] = it.args.map((a) => a.v);
            if (!ref) throw new JqlError('linkedIssues() needs an issue key');
            const other = `(SELECT id FROM issues WHERE key = ${P(ref)})`;
            let types = '';
            if (kind) {
              const k = String(kind).toLowerCase();
              const t = [['Blocks', 'blocks', 'is blocked by'], ['Cloners', 'clones', 'is cloned by'], ['Duplicate', 'duplicates', 'is duplicated by'], ['Relates', 'relates to', 'relates to']].find((x) => x.slice(1).includes(k) || x[0].toLowerCase() === k);
              if (!t) throw new JqlError(`unknown link type '${kind}'`);
              // "linkedIssues(A, blocks)": issues that A blocks
              if (k === t[1] && k !== t[2]) return `EXISTS (SELECT 1 FROM issue_links x WHERE x.type = '${t[0]}' AND x.source_id = ${other} AND x.target_id = i.id)`;
              if (k === t[2] && k !== t[1]) return `EXISTS (SELECT 1 FROM issue_links x WHERE x.type = '${t[0]}' AND x.target_id = ${other} AND x.source_id = i.id)`;
              types = ` AND x.type = '${t[0]}'`;
            }
            return `EXISTS (SELECT 1 FROM issue_links x WHERE ((x.source_id = ${other} AND x.target_id = i.id) OR (x.target_id = ${other} AND x.source_id = i.id))${types})`;
          });
          const inner = `(${conds.join(' OR ')})`;
          return neg ? `NOT ${inner}` : inner;
        }
        if (range) {
          const m = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(lit(items[0]));
          if (!m) throw new JqlError(`invalid issue key '${lit(items[0])}'`);
          return `(i.project_id = (SELECT id FROM projects WHERE key = ${P(m[1])}) AND i.number ${op} ${P(Number(m[2]))})`;
        }
        return eqIn('i.key', (it) => P(lit(it)));
      }
      case 'summary':
        return eqIn('lower(i.summary)', (it) => `lower(${P(lit(it))})`);
      case 'status':
        return eqIn('i.status_id', (it) => `(SELECT id FROM statuses WHERE lower(name) = lower(${P(lit(it))}) OR CAST(id AS TEXT) = ${P(lit(it))})`);
      case 'statuscategory':
        return eqIn('(SELECT category FROM statuses WHERE id = i.status_id)', (it) => {
          const c = CATEGORY_ALIASES[lit(it).toLowerCase()] ?? { 2: 'todo', 4: 'inprogress', 3: 'done' }[lit(it)];
          if (!c) throw new JqlError(`unknown status category '${lit(it)}'`);
          return P(c);
        });
      case 'priority':
        if (range) {
          const ord = { highest: 1, high: 2, medium: 3, low: 4, lowest: 5 }[lit(items[0]).toLowerCase()];
          if (!ord) throw new JqlError(`unknown priority '${lit(items[0])}'`);
          // "priority > Medium" means *more* important, i.e. a smaller ordinal
          const flip = { '>': '<', '>=': '<=', '<': '>', '<=': '>=' }[op];
          return `${PRIORITY_ORDER} ${flip} ${P(ord)}`;
        }
        return eqIn('lower(i.priority)', (it) => `lower(${P(lit(it))})`);
      case 'type':
        return eqIn('lower(i.type)', (it) => {
          let v = lit(it).toLowerCase();
          if (v === 'sub-task' || v === 'sub task') v = 'subtask';
          if (/^\d+$/.test(v)) v = (TYPE_IDS[Number(v) - 1] ?? v).toLowerCase(); // issue type ids, as Jira tools send
          return P(v);
        });
      case 'assignee':
        return eqIn('i.assignee_id', userVal);
      case 'reporter':
        return eqIn('i.reporter_id', userVal);
      case 'watcher': {
        const inner = `EXISTS (SELECT 1 FROM watchers w WHERE w.issue_id = i.id AND w.user_id IN (${items.map(userVal).join(', ')}))`;
        return neg ? `NOT ${inner}` : inner;
      }
      case 'labels': {
        const inner = `EXISTS (SELECT 1 FROM json_each(i.labels) j WHERE lower(j.value) IN (${items.map((it) => `lower(${P(lit(it))})`).join(', ')}))`;
        return neg ? `NOT ${inner}` : inner;
      }
      case 'sprint': {
        const conds = items.map((it) => {
          if (it.kind === 'fn') {
            const state = { opensprints: 'active', futuresprints: 'future', closedsprints: 'closed' }[it.name];
            if (!state) throw new JqlError(`function ${it.name}() is not valid for sprint`);
            return `i.sprint_id IN (SELECT id FROM sprints WHERE state = ${P(state)})`;
          }
          return `i.sprint_id IN (SELECT id FROM sprints WHERE lower(name) = lower(${P(it.v)}) OR CAST(id AS TEXT) = ${P(it.v)})`;
        });
        const inner = `(${conds.join(' OR ')})`;
        return neg ? `(i.sprint_id IS NULL OR NOT ${inner})` : inner;
      }
      case 'parent':
        return eqIn('i.parent_id', (it) => `(SELECT id FROM issues WHERE key = ${P(lit(it))})`);
      case 'resolution':
        return eqIn("COALESCE(lower(i.resolution), 'unresolved')", (it) => `lower(${P(lit(it))})`);
      case 'storypoints': {
        const n = Number(lit(items[0]));
        if (multi) return eqIn('i.story_points', (it) => P(Number(lit(it))));
        if (Number.isNaN(n)) throw new JqlError('story points must be numeric');
        return op === '!=' ? `(i.story_points IS NULL OR i.story_points != ${P(n)})` : `i.story_points ${op} ${P(n)}`;
      }
      case 'rank':
        throw new JqlError('rank can only be used in ORDER BY');
      case 'component': {
        const inner = `EXISTS (SELECT 1 FROM issue_components x JOIN components c ON c.id = x.component_id WHERE x.issue_id = i.id AND (${items.map((it) => `lower(c.name) = lower(${P(lit(it))}) OR CAST(c.id AS TEXT) = ${P(lit(it))}`).join(' OR ')}))`;
        return neg ? `NOT ${inner}` : inner;
      }
      case 'fixversion': case 'affectedversion': {
        const kind = f === 'fixversion' ? 'fix' : 'affects';
        const conds = items.map((it) => {
          if (it.kind === 'fn') {
            const rel = { releasedversions: 1, unreleasedversions: 0 }[it.name];
            if (rel === undefined) throw new JqlError(`function ${it.name}() is not valid for '${field}'`);
            return `v.released = ${rel}`;
          }
          return `lower(v.name) = lower(${P(it.v)}) OR CAST(v.id AS TEXT) = ${P(it.v)}`;
        });
        const inner = `EXISTS (SELECT 1 FROM issue_versions x JOIN versions v ON v.id = x.version_id WHERE x.issue_id = i.id AND x.kind = '${kind}' AND (${conds.join(' OR ')}))`;
        return neg ? `NOT ${inner}` : inner;
      }
      case 'severity':
        return eqIn('lower(i.severity)', (it) => `lower(${P(lit(it))})`);
      case 'environment':
        return eqIn('lower(i.environment)', (it) => `lower(${P(lit(it))})`);
      case 'level': // security level, by name or id (only issues someone may see are searched anyway)
        return eqIn('i.security_level_id', (it) => `(SELECT l.id FROM security_levels l WHERE l.project_id = i.project_id AND (l.name = ${P(lit(it))} COLLATE NOCASE OR l.id = ${P(lit(it))}))`);
      case 'flagged': {
        const on = items.some((it) => /^(impediment|true|yes|1)$/i.test(lit(it)));
        return `i.flagged = ${on !== neg ? 1 : 0}`;
      }
      case 'issuelinktype': {
        const names = items.map((it) => lit(it).toLowerCase());
        const conds = [];
        for (const t of [['Blocks', 'blocks', 'is blocked by'], ['Cloners', 'clones', 'is cloned by'], ['Duplicate', 'duplicates', 'is duplicated by'], ['Relates', 'relates to', 'relates to']]) {
          if (names.includes(t[0].toLowerCase())) conds.push(`(x.type = '${t[0]}')`);
          if (names.includes(t[1])) conds.push(`(x.type = '${t[0]}' AND x.source_id = i.id)`);
          if (names.includes(t[2])) conds.push(`(x.type = '${t[0]}' AND x.target_id = i.id)`);
        }
        if (!conds.length) throw new JqlError(`unknown issue link type '${names.join(', ')}'`);
        const inner = `EXISTS (SELECT 1 FROM issue_links x WHERE (x.source_id = i.id OR x.target_id = i.id) AND (${conds.join(' OR ')}))`;
        return neg ? `NOT ${inner}` : inner;
      }
      case 'originalestimate': case 'remainingestimate': case 'timespent': {
        const col = { originalestimate: 'i.original_estimate', remainingestimate: 'i.remaining_estimate', timespent: 'i.time_spent' }[f];
        if (multi) return eqIn(col, (it) => P(parseDuration(lit(it))));
        const sec = parseDuration(lit(items[0]));
        return op === '!=' ? `(${col} IS NULL OR ${col} != ${P(sec)})` : `${col} ${op} ${P(sec)}`;
      }
      case 'created': case 'updated': case 'resolved': case 'due': case 'startdate': {
        const col = { created: 'i.created_at', updated: 'i.updated_at', resolved: 'i.resolved_at', due: 'i.due_date', startdate: 'i.start_date' }[f];
        if (multi) throw new JqlError(`IN is not supported for date field '${field}'`);
        const it = items[0];
        const raw = it.kind === 'fn' ? null : it.v;
        if (f === 'due' || f === 'startdate') { // stored as yyyy-mm-dd
          const d = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : dateValue(raw, it.kind === 'fn' ? it.name : null).slice(0, 10);
          return op === '!=' ? `(${col} IS NULL OR ${col} != ${P(d)})` : `${col} ${op} ${P(d)}`;
        }
        if ((op === '=' || op === '!=') && raw && /^\d{4}-\d{2}-\d{2}$/.test(raw))
          return `substr(${col}, 1, 10) ${op} ${P(raw)}`;
        return `${col} ${op} ${P(dateValue(raw, it.kind === 'fn' ? it.name : null))}`;
      }
      default:
        throw new JqlError(`operator '${op}' is not supported for '${field}'`);
    }
  }

  function customClause(def, op, val) {
    const path = `'$."${def.id}"'`;
    const col = `json_extract(i.custom, ${path})`;
    const neg = op === '!=' || op === 'NOT IN' || op === 'IS NOT' || op === '!~';
    const scope = `i.project_id = ${P(def.project_id)}`;
    if (op === 'IS' || op === 'IS NOT' || val.kind === 'empty') {
      if (val.kind !== 'empty') throw new JqlError(`'${op}' must be followed by EMPTY`);
      return neg ? `(${scope} AND ${col} IS NOT NULL)` : `(${scope} AND ${col} IS NULL)`;
    }
    const items = val.kind === 'list' ? val.items : [val];
    const lits = items.map((it) => { if (it.kind !== 'lit') throw new JqlError(`functions are not valid for '${def.name}'`); return it.v; });
    if (op === '~' || op === '!~') {
      const term = `%${lits[0].replace(/[%_\\]/g, (m) => '\\' + m).replace(/\*/g, '%')}%`;
      const e = `CAST(${col} AS TEXT) LIKE ${P(term)} ESCAPE '\\'`;
      return `(${scope} AND ${neg ? `(${col} IS NULL OR NOT ${e})` : e})`;
    }
    if (['>', '>=', '<', '<='].includes(op)) {
      if (!['number', 'date'].includes(def.type)) throw new JqlError(`'${op}' only works on number and date fields`);
      const v = def.type === 'number' ? Number(lits[0]) : lits[0];
      return `(${scope} AND ${col} ${op} ${P(v)})`;
    }
    let match;
    if (def.type === 'multiselect') match = `EXISTS (SELECT 1 FROM json_each(i.custom, ${path}) j WHERE lower(j.value) IN (${lits.map((l) => `lower(${P(l)})`).join(', ')}))`;
    else if (def.type === 'user') match = `${col} IN (${lits.map((l) => `(SELECT id FROM users WHERE lower(email) = lower(${P(l)}) OR lower(display_name) = lower(${P(l)}) OR CAST(id AS TEXT) = ${P(l)})`).join(', ')})`;
    else if (def.type === 'number') match = `${col} IN (${lits.map((l) => P(Number(l))).join(', ')})`;
    else match = `lower(CAST(${col} AS TEXT)) IN (${lits.map((l) => `lower(${P(l)})`).join(', ')})`;
    return `(${scope} AND ${neg ? `(${col} IS NULL OR NOT ${match})` : match})`;
  }

  function walk(n) {
    if (!n) return '1=1';
    if (n.op === 'AND' || n.op === 'OR') return `(${walk(n.left)} ${n.op} ${walk(n.right)})`;
    if (n.op === 'NOT') return `NOT (${walk(n.expr)})`;
    return compileClause(n);
  }

  const whereSql = walk(where);
  const ORDER_COLS = {
    created: 'i.created_at', updated: 'i.updated_at', resolved: 'i.resolved_at', due: 'i.due_date',
    priority: PRIORITY_ORDER, key: 'i.project_id, i.number', rank: 'i.rank', summary: 'lower(i.summary)',
    status: '(SELECT position FROM statuses WHERE id = i.status_id)', type: 'i.type', storypoints: 'i.story_points',
    assignee: '(SELECT display_name FROM users WHERE id = i.assignee_id)',
    reporter: '(SELECT display_name FROM users WHERE id = i.reporter_id)',
    project: '(SELECT key FROM projects WHERE id = i.project_id)',
    severity: `CASE lower(i.severity) ${DEFAULT_SEVERITIES.map((s, n) => `WHEN '${s.toLowerCase()}' THEN ${n + 1}`).join(' ')} ELSE ${DEFAULT_SEVERITIES.length + 1} END`,
    startdate: 'i.start_date', originalestimate: 'i.original_estimate', remainingestimate: 'i.remaining_estimate', timespent: 'i.time_spent',
    component: '(SELECT MIN(lower(c.name)) FROM issue_components x JOIN components c ON c.id = x.component_id WHERE x.issue_id = i.id)',
    fixversion: "(SELECT MIN(v.position) FROM issue_versions x JOIN versions v ON v.id = x.version_id WHERE x.issue_id = i.id AND x.kind = 'fix')",
  };
  const orderSql = order.map(({ field, dir }) => {
    const f = FIELD_ALIASES[field.toLowerCase()];
    const col = ORDER_COLS[f];
    if (!col) throw new JqlError(`cannot ORDER BY '${field}'`);
    // Jira semantics: "priority DESC" = most important first
    let d = dir ?? (['created', 'updated', 'resolved', 'priority'].includes(f) ? 'DESC' : 'ASC');
    if (f === 'priority') d = d === 'DESC' ? 'ASC' : 'DESC';
    return col.split(', ').map((c) => `${c} ${d}`).join(', ');
  });
  orderSql.push('i.id DESC');
  let restricted = whereSql;
  if (currentUserId != null && !unrestricted) {
    const b = issueSeenSql(db.prepare('SELECT * FROM users WHERE id = ?').get(currentUserId), 'i'); // projects, and security levels
    restricted = `(${whereSql}) AND ${b.sql}`;
    params.push(...b.params);
  }
  return { where: restricted, orderBy: orderSql.join(', '), params };
}
