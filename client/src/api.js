// Thin wrapper over the REST API (same paths as Jira's /rest/api/2 and /rest/agile/1.0)
const TOKEN_KEY = 'trackr.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(method, path, body) {
  const isForm = body instanceof FormData;
  const res = await fetch(path, {
    method,
    headers: { ...(isForm ? {} : { 'content-type': 'application/json' }), ...(getToken() ? { authorization: `Bearer ${getToken()}` } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith('/rest/auth')) {
    setToken(null);
    window.dispatchEvent(new Event('trackr:logout'));
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new ApiError(res.status, [...(data?.errorMessages ?? []), ...Object.values(data?.errors ?? {})].filter(Boolean).join(' ') || res.statusText);
    err.fields = data?.errors ?? {}; // per-field messages, for forms
    throw err;
  }
  return data;
}

const A = '/rest/api/2';
const G = '/rest/agile/1.0';
const enc = encodeURIComponent;

export const api = {
  // first-run setup and server settings
  setupStatus: () => request('GET', '/rest/setup/1.0/status'),
  setupVerify: (setupCode) => request('POST', '/rest/setup/1.0/verify-code', { setupCode }),
  setupComplete: (b) => request('POST', '/rest/setup/1.0', b),
  setupTestEmail: (b) => request('POST', '/rest/setup/1.0/test-email', b),
  setupCheckCobord: (b) => request('POST', '/rest/setup/1.0/check-cobord', b),
  serverSettings: () => request('GET', '/rest/setup/1.0/settings'),
  saveServerSettings: (b) => request('PUT', '/rest/setup/1.0/settings', b),
  // moving from Jira
  jiraImportPreview: (csv) => request('POST', '/rest/import/1.0/jira/preview', { csv }),
  jiraImport: (b) => request('POST', '/rest/import/1.0/jira', b),
  // co-bord (whiteboards)
  cobordImportStatus: () => request('GET', '/rest/cobord/1.0/import'),
  cobordImport: (b) => request('POST', '/rest/cobord/1.0/import', b),
  cobordConfig: () => request('GET', '/rest/cobord/1.0/config'),
  cobordSession: (next) => request('POST', '/rest/cobord/1.0/session', { next }),
  // web links other tools add (Jira's remote links, v3 API)
  remoteLinks: (key) => request('GET', `/rest/api/3/issue/${enc(key)}/remotelink`),
  deleteRemoteLink: (key, id) => request('DELETE', `/rest/api/3/issue/${enc(key)}/remotelink/${id}`),
  // auth
  config: () => request('GET', '/rest/auth/1/config'),
  login: (email, password) => request('POST', '/rest/auth/1/session', { email, password }),
  register: (b) => request('POST', '/rest/auth/1/register', b),
  logout: () => request('DELETE', '/rest/auth/1/session'),
  myself: () => request('GET', `${A}/myself`),
  // users
  users: (query = '') => request('GET', `${A}/user/search?query=${enc(query)}&maxResults=1000`),
  allUsers: () => request('GET', `${A}/user/search?includeInactive=1&maxResults=1000`),
  createUser: (b) => request('POST', `${A}/user`, b),
  updateUser: (id, b) => request('PUT', `${A}/user/${id}`, b),
  // meta
  statuses: () => request('GET', `${A}/status`),
  labels: (project) => request('GET', `${A}/label${project ? `?project=${enc(project)}` : ''}`),
  // projects
  projects: () => request('GET', `${A}/project`),
  project: (key) => request('GET', `${A}/project/${enc(key)}`),
  createProject: (b) => request('POST', `${A}/project`, b),
  updateProject: (key, b) => request('PUT', `${A}/project/${enc(key)}`, b),
  deleteProject: (key) => request('DELETE', `${A}/project/${enc(key)}`),
  // issues
  issue: (key) => request('GET', `${A}/issue/${enc(key)}`),
  createIssue: (fields) => request('POST', `${A}/issue`, { fields }),
  updateIssue: (key, fields) => request('PUT', `${A}/issue/${enc(key)}`, { fields }),
  deleteIssue: (key, deleteSubtasks) => request('DELETE', `${A}/issue/${enc(key)}${deleteSubtasks ? '?deleteSubtasks=true' : ''}`),
  transition: (key, statusId) => request('POST', `${A}/issue/${enc(key)}/transitions`, { transition: { id: String(statusId) } }),
  comments: (key) => request('GET', `${A}/issue/${enc(key)}/comment`),
  addComment: (key, body, attachmentIds) => request('POST', `${A}/issue/${enc(key)}/comment`, { body, ...(attachmentIds?.length ? { attachmentIds } : {}) }),
  // fields a project uses, components, versions, custom fields
  fieldConfig: (key) => request('GET', `${A}/project/${enc(key)}/fieldconfig`),
  saveFieldConfig: (key, fields) => request('PUT', `${A}/project/${enc(key)}/fieldconfig`, { fields }),
  createCustomField: (key, b) => request('POST', `${A}/project/${enc(key)}/customfield`, b),
  updateCustomField: (key, id, b) => request('PUT', `${A}/project/${enc(key)}/customfield/${id}`, b),
  deleteCustomField: (key, id) => request('DELETE', `${A}/project/${enc(key)}/customfield/${id}`),
  orderCustomFields: (key, ids) => request('PUT', `${A}/project/${enc(key)}/customfield-order`, { ids }),
  components: (key) => request('GET', `${A}/project/${enc(key)}/components`),
  createComponent: (b) => request('POST', `${A}/component`, b),
  updateComponent: (id, b) => request('PUT', `${A}/component/${id}`, b),
  deleteComponent: (id) => request('DELETE', `${A}/component/${id}`),
  versions: (key) => request('GET', `${A}/project/${enc(key)}/versions`),
  createVersion: (b) => request('POST', `${A}/version`, b),
  updateVersion: (id, b) => request('PUT', `${A}/version/${id}`, b),
  deleteVersion: (id) => request('DELETE', `${A}/version/${id}`),
  // linked issues and work log
  addIssueLink: (type, inwardKey, outwardKey) => request('POST', `${A}/issueLink`, { type: { name: type }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } }),
  deleteIssueLink: (id) => request('DELETE', `${A}/issueLink/${id}`),
  issuePicker: (query) => request('GET', `/rest/api/3/issue/picker?query=${enc(query)}`),
  worklogs: (key) => request('GET', `${A}/issue/${enc(key)}/worklog`),
  addWorklog: (key, b) => request('POST', `${A}/issue/${enc(key)}/worklog`, b),
  deleteWorklog: (key, id) => request('DELETE', `${A}/issue/${enc(key)}/worklog/${id}`),
  editComment: (key, id, body) => request('PUT', `${A}/issue/${enc(key)}/comment/${id}`, { body }),
  deleteComment: (key, id) => request('DELETE', `${A}/issue/${enc(key)}/comment/${id}`),
  changelog: (key) => request('GET', `${A}/issue/${enc(key)}/changelog`),
  watch: (key) => request('POST', `${A}/issue/${enc(key)}/watchers`, {}),
  unwatch: (key) => request('DELETE', `${A}/issue/${enc(key)}/watchers`),
  search: (jql, startAt = 0, maxResults = 50) => request('POST', `${A}/search`, { jql, startAt, maxResults }),
  // filters
  filters: () => request('GET', `${A}/filter`),
  createFilter: (b) => request('POST', `${A}/filter`, b),
  deleteFilter: (id) => request('DELETE', `${A}/filter/${id}`),
  // agile
  boardIssues: (key, jql) => request('GET', `${G}/board/${enc(key)}/issue${jql ? `?jql=${enc(jql)}` : ''}`),
  backlog: (key, jql) => request('GET', `${G}/board/${enc(key)}/backlog${jql ? `?jql=${enc(jql)}` : ''}`),
  sprints: (key, state) => request('GET', `${G}/board/${enc(key)}/sprint${state ? `?state=${state}` : ''}`),
  epics: (key) => request('GET', `${G}/board/${enc(key)}/epic`),
  velocity: (key) => request('GET', `${G}/board/${enc(key)}/velocity`),
  createSprint: (b) => request('POST', `${G}/sprint`, b),
  updateSprint: (id, b) => request('POST', `${G}/sprint/${id}`, b),
  deleteSprint: (id) => request('DELETE', `${G}/sprint/${id}`),
  moveToSprint: (id, issues) => request('POST', `${G}/sprint/${id}/issue`, { issues }),
  moveToBacklog: (issues) => request('POST', `${G}/backlog/issue`, { issues }),
  sprintReport: (id) => request('GET', `${G}/sprint/${id}/report`),
  // attachments
  attachments: (key) => request('GET', `${A}/issue/${enc(key)}/attachments`),
  uploadAttachments: (key, files) => { const fd = new FormData(); [...files].forEach((f) => fd.append('file', f)); return request('POST', `${A}/issue/${enc(key)}/attachments`, fd); },
  deleteAttachment: (id) => request('DELETE', `${A}/attachment/${id}`),
  attachmentBlob: async (url) => {
    const res = await fetch(url, { headers: { authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new ApiError(res.status, 'Could not load attachment');
    return res.blob();
  },
  // profile / tokens
  tokens: () => request('GET', `${A}/myself/tokens`),
  createToken: (label) => request('POST', `${A}/myself/tokens`, { label }),
  deleteToken: (id) => request('DELETE', `${A}/myself/tokens/${id}`),
  // admin: webhooks + delivery
  webhookEvents: () => request('GET', '/rest/webhooks/1.0/events'),
  webhooks: () => request('GET', '/rest/webhooks/1.0/webhook'),
  webhook: (id) => request('GET', `/rest/webhooks/1.0/webhook/${id}`),
  createWebhook: (b) => request('POST', '/rest/webhooks/1.0/webhook', b),
  updateWebhook: (id, b) => request('PUT', `/rest/webhooks/1.0/webhook/${id}`, b),
  deleteWebhook: (id) => request('DELETE', `/rest/webhooks/1.0/webhook/${id}`),
  testWebhook: (id) => request('POST', `/rest/webhooks/1.0/webhook/${id}/test`),
  deliveryLog: (kind) => request('GET', `/rest/delivery/log${kind ? `?kind=${kind}` : ''}`),
  retryDelivery: (id) => request('POST', `/rest/delivery/${id}/retry`),
  testEmail: () => request('POST', '/rest/delivery/test-email'),
  // dashboards + gadgets
  dashboards: () => request('GET', `${A}/dashboard`),
  dashboard: (id) => request('GET', `${A}/dashboard/${id}`),
  createDashboard: (b) => request('POST', `${A}/dashboard`, b),
  updateDashboard: (id, b) => request('PUT', `${A}/dashboard/${id}`, b),
  copyDashboard: (id, name) => request('POST', `${A}/dashboard/${id}/copy`, { name }),
  deleteDashboard: (id) => request('DELETE', `${A}/dashboard/${id}`),
  statTypes: () => request('GET', '/rest/gadget/1.0/stattypes'),
  gadget: (path, params) => request('GET', `/rest/gadget/1.0/${path}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''))}`),
  rank: (issues, { before, after }) => request('PUT', `${G}/issue/rank`, { issues, ...(before ? { rankBeforeIssue: before } : { rankAfterIssue: after }) }),
};
