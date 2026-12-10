// The Jira client ProDash was written against, answered in-process from Trackr's database with the same
// v3 shapes the HTTP API returns (see ../jira3.js), and with the signed-in user's identity.
import { db } from '../db.js';
import { HttpError } from '../db.js';
import { searchV3, allIssueTypes } from '../jira3.js';

export class JiraError extends Error {
  constructor(status, detail) {
    super(`Jira ${status}${detail ? `: ${detail}` : ''}`);
    this.status = status;
    this.detail = detail;
  }
}

const PAGE = 100;

export function createTrackrJiraClient(userId) {
  const wrap = (fn) => {
    try { return fn(); } catch (e) {
      if (e instanceof HttpError) throw new JiraError(e.status, e.message.replace(/^Error in the JQL query: /, ''));
      throw e;
    }
  };
  return {
    async myself() { return { accountId: String(userId) }; },
    async projects() { return db.prepare('SELECT key, name FROM projects ORDER BY name').all().map((p) => ({ key: p.key, name: p.name })); },
    async issueTypes(projectKey) {
      if (!db.prepare('SELECT 1 FROM projects WHERE key = ?').get(projectKey)) throw new JiraError(404, `No project could be found with key '${projectKey}'.`);
      return allIssueTypes().map((t) => ({ id: t.id, name: t.name, subtask: t.subtask, hierarchyLevel: t.hierarchyLevel }));
    },
    async labels() { return db.prepare('SELECT DISTINCT j.value AS v FROM issues, json_each(issues.labels) j ORDER BY v').all().map((r) => r.v); },
    async components() { return []; },
    async search(jql, fields, limit, expand) {
      return wrap(() => {
        const issues = [];
        let startAt = 0, more = true;
        while (more && issues.length < limit) {
          const r = searchV3({ jql, fields, expand, startAt, maxResults: PAGE, userId });
          issues.push(...r.issues);
          more = r.more;
          startAt += PAGE;
        }
        return { issues: issues.slice(0, limit), truncated: more || issues.length > limit };
      });
    },
  };
}
