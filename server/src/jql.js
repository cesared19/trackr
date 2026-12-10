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
import { HttpError } from './db.js';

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
  // Trackr has no components or versions: those fields are always empty
  component: 'component', components: 'component', fixversion: 'component', fixversions: 'component', affectedversion: 'component',
};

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

export function compileJql(src, { currentUserId } = {}) {
  const { where, order } = parse(String(src ?? '').trim());
  const params = [];
  const P = (v) => { params.push(v); return '?'; };

  const userVal = (v) => {
    if (v.kind === 'fn') {
      if (v.name === 'currentuser') return P(currentUserId ?? -1);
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
    if (!f) throw new JqlError(`field '${field}' does not exist`);
    const neg = op === '!=' || op === 'NOT IN' || op === 'IS NOT' || op === '!~';

    // IS EMPTY / IS NOT EMPTY
    if (op === 'IS' || op === 'IS NOT' || val.kind === 'empty') {
      if (val.kind !== 'empty') throw new JqlError(`'${op}' must be followed by EMPTY`);
      const col = {
        assignee: 'i.assignee_id', reporter: 'i.reporter_id', sprint: 'i.sprint_id', parent: 'i.parent_id',
        storypoints: 'i.story_points', due: 'i.due_date', resolution: 'i.resolution', resolved: 'i.resolved_at',
        description: "NULLIF(i.description, '')",
      }[f];
      if (f === 'labels') return `${neg ? '' : 'NOT '}EXISTS (SELECT 1 FROM json_each(i.labels))`;
      if (f === 'component') return neg ? '0' : '1';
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
      const inner = parts.length === 1 && !multi ? `${colExpr} = ${parts[0]}` : `${colExpr} IN (${parts.join(', ')})`;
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
      case 'component':
        return neg ? '1' : '0';
      case 'created': case 'updated': case 'resolved': case 'due': {
        const col = { created: 'i.created_at', updated: 'i.updated_at', resolved: 'i.resolved_at', due: 'i.due_date' }[f];
        if (multi) throw new JqlError(`IN is not supported for date field '${field}'`);
        const it = items[0];
        const raw = it.kind === 'fn' ? null : it.v;
        if (f === 'due') { // due dates are stored as yyyy-mm-dd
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
  return { where: whereSql, orderBy: orderSql.join(', '), params };
}
