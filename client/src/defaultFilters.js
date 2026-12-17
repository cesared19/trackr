import { tr } from './i18n.js';

// Jira's default filters, for one project: under Filters in the project's sidebar. Each opens the project's List with
// its JQL and ?view=<id>, so the List is titled with the filter's name while the search is unchanged.
const DEFAULTS = [
  ['my-open', tr("My open issues"), 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC'],
  ['reported', tr("Reported by me"), 'reporter = currentUser() ORDER BY created DESC'],
  ['all', tr("All issues"), 'ORDER BY created DESC'],
  ['open', tr("Open issues"), 'resolution = Unresolved ORDER BY priority DESC, updated DESC'],
  ['done', tr("Done issues"), 'statusCategory = Done ORDER BY updated DESC'],
  ['created', tr("Created recently"), 'created >= -1w ORDER BY created DESC'],
  ['resolved', tr("Resolved recently"), 'resolved >= -1w ORDER BY resolved DESC'],
  ['updated', tr("Updated recently"), 'updated >= -1w ORDER BY updated DESC'],
];

/** The default filters of a project: { id, name, jql, url }. */
export function defaultFilters(projectKey) {
  return DEFAULTS.map(([id, name, rest]) => {
    const jql = rest.startsWith('ORDER BY') ? `project = ${projectKey} ${rest}` : `project = ${projectKey} AND ${rest}`;
    return { id, name: tr(name), jql, url: `/projects/${projectKey}/issues?jql=${encodeURIComponent(jql)}&view=${id}` };
  });
}

/** The default filter a List shows, when its ?view= and JQL are still one of them. */
export const defaultFilterFor = (projectKey, view, jql) => (projectKey && view ? defaultFilters(projectKey).find((f) => f.id === view && f.jql === jql) : null);
