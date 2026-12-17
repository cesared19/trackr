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
  searchEverything: (q, limit = 6) => request('GET', `/rest/trackr/1.0/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  incomingEmail: () => request('GET', '/rest/trackr/1.0/incoming-email'),
  checkIncomingEmail: () => request('POST', '/rest/trackr/1.0/incoming-email/check'),
  newIncomingEmailToken: () => request('POST', '/rest/trackr/1.0/incoming-email/token'),
  deleteIncomingEmailToken: () => request('DELETE', '/rest/trackr/1.0/incoming-email/token'),
  saveIncomingEmailRoute: (address, b) => request('PUT', `/rest/trackr/1.0/incoming-email/routes/${encodeURIComponent(address)}`, b),
  deleteIncomingEmailRoute: (address) => request('DELETE', `/rest/trackr/1.0/incoming-email/routes/${encodeURIComponent(address)}`),
  saveServerSettings: (b) => request('PUT', '/rest/setup/1.0/settings', b),
  // moving from Jira
  jiraImportPreview: (csv) => request('POST', '/rest/import/1.0/jira/preview', { csv }),
  jiraImport: (b) => request('POST', '/rest/import/1.0/jira', b),
  // co-bord (whiteboards)
  cobordImportStatus: () => request('GET', '/rest/cobord/1.0/import'),
  cobordImport: (b) => request('POST', '/rest/cobord/1.0/import', b),
  cobordConfig: () => request('GET', '/rest/cobord/1.0/config'),
  cobordSession: (next) => request('POST', '/rest/cobord/1.0/session', { next }),
  sparkyConfig: () => request('GET', '/rest/sparkytc/1.0/config'),
  sparkySession: (next) => request('POST', '/rest/sparkytc/1.0/session', { next }),
  stockConfig: () => request('GET', '/rest/sparkstock/1.0/config'),
  stockSession: (next) => request('POST', '/rest/sparkstock/1.0/session', { next }),
  sparkyImportStatus: () => request('GET', '/rest/sparkytc/1.0/import'),
  sparkyImport: (b) => request('POST', '/rest/sparkytc/1.0/import', b),
  sparkyImportFile: (file) => { const fd = new FormData(); fd.append('backup', file); return request('POST', '/rest/sparkytc/1.0/import/file', fd); },
  // web links other tools add (Jira's remote links, v3 API)
  remoteLinks: (key) => request('GET', `/rest/api/3/issue/${enc(key)}/remotelink`),
  deleteRemoteLink: (key, id) => request('DELETE', `/rest/api/3/issue/${enc(key)}/remotelink/${id}`),
  // auth
  config: () => request('GET', '/rest/auth/1/config'),
  login: (email, password) => request('POST', '/rest/auth/1/session', { email, password }),
  register: (b) => request('POST', '/rest/auth/1/register', b),
  // single sign-on: start (returns the provider's address) and swap the one-time code for a session
  ssoStart: (provider, body = {}) => request('POST', `/rest/auth/1/sso/${provider}/start`, body),
  // invitations: members and guests by email
  invitations: () => request('GET', '/rest/trackr/1.0/invitations'),
  invite: (b) => request('POST', '/rest/trackr/1.0/invitations', b),
  resendInvitation: (id) => request('POST', `/rest/trackr/1.0/invitations/${id}/resend`),
  withdrawInvitation: (id) => request('DELETE', `/rest/trackr/1.0/invitations/${id}`),
  invitationInfo: (token) => request('GET', `/rest/auth/1/invitations/${encodeURIComponent(token)}`),
  acceptInvitation: (token, b) => request('POST', `/rest/auth/1/invitations/${encodeURIComponent(token)}/accept`, b),
  ssoExchange: (code, verifier) => request('POST', '/rest/auth/1/sso/exchange', { code, verifier }),
  signInSettings: () => request('GET', '/rest/trackr/1.0/sign-in'),
  saveSignInProvider: (id, b) => request('PUT', `/rest/trackr/1.0/sign-in/providers/${id}`, b),
  savePasswordSignIn: (passwordSignIn) => request('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn }),
  signInTestResult: (code) => request('GET', `/rest/trackr/1.0/sign-in/test/${encodeURIComponent(code)}`),
  directory: () => request('GET', '/rest/trackr/1.0/directory'),
  saveDirectory: (b) => request('PUT', '/rest/trackr/1.0/directory', b),
  googleGroups: () => request('GET', '/rest/trackr/1.0/directory/google-groups'),
  linkGoogleGroups: (links) => request('POST', '/rest/trackr/1.0/directory/links', { links }),
  unlinkGoogleGroup: (groupId) => request('DELETE', `/rest/trackr/1.0/directory/links/${groupId}`),
  syncDirectory: () => request('POST', '/rest/trackr/1.0/directory/sync'),
  scimTokens: () => request('GET', '/rest/trackr/1.0/scim-tokens'),
  createScimToken: (label) => request('POST', '/rest/trackr/1.0/scim-tokens', { label }),
  revokeScimToken: (id) => request('DELETE', `/rest/trackr/1.0/scim-tokens/${id}`),
  saveSessionDays: (sessionMaxDays) => request('PUT', '/rest/trackr/1.0/sign-in/sessions', { sessionMaxDays }),
  unlinkIdentity: (userId, provider) => request('DELETE', `/rest/trackr/1.0/sign-in/identities/${userId}/${provider}`),
  logout: () => request('DELETE', '/rest/auth/1/session'),
  myself: () => request('GET', `${A}/myself`),
  // users
  users: (query = '') => request('GET', `${A}/user/search?query=${enc(query)}&maxResults=1000`),
  allUsers: () => request('GET', `${A}/user/search?includeInactive=1&maxResults=1000`),
  createUser: (b) => request('POST', `${A}/user`, b),
  updateUser: (id, b) => request('PUT', `${A}/user/${id}`, b),
  setPhoto: (image, id = null) => request('PUT', id ? `${A}/user/${enc(id)}/avatar` : `${A}/myself/avatar`, { image }),
  removePhoto: (id = null) => request('DELETE', id ? `${A}/user/${enc(id)}/avatar` : `${A}/myself/avatar`),
  userTypes: () => request('GET', '/rest/trackr/1.0/user-types'),
  createUserType: (b) => request('POST', '/rest/trackr/1.0/user-types', b),
  saveUserType: (id, b) => request('PUT', `/rest/trackr/1.0/user-types/${id}`, b),
  deleteUserType: (id) => request('DELETE', `/rest/trackr/1.0/user-types/${id}`),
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
  automation: (key) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/automation`),
  createAutomationRule: (key, b) => request('POST', `/rest/trackr/1.0/project/${enc(key)}/automation`, b),
  saveAutomationRule: (key, id, b) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/automation/${enc(id)}`, b),
  deleteAutomationRule: (key, id) => request('DELETE', `/rest/trackr/1.0/project/${enc(key)}/automation/${enc(id)}`),
  automationRuns: (key, id) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/automation/${enc(id)}/runs`),
  runAutomationRule: (key, id, b) => request('POST', `/rest/trackr/1.0/project/${enc(key)}/automation/${enc(id)}/run`, b),
  projectSidebar: (key) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/sidebar`),
  saveProjectSidebar: (key, b) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/sidebar`, b),
  saveMySidebar: (b) => request('PUT', '/rest/trackr/1.0/myself/sidebar', b),
  mySecurity: () => request('GET', '/rest/trackr/1.0/myself/security'),
  changePassword: (b) => request('PUT', '/rest/trackr/1.0/myself/password', b),
  signOutOthers: () => request('POST', '/rest/trackr/1.0/myself/sign-out-others'),
  starred: () => request('GET', '/rest/trackr/1.0/myself/starred'),
  setStar: (kind, id, on) => request(on ? 'PUT' : 'DELETE', `/rest/trackr/1.0/myself/starred/${enc(kind)}/${enc(id)}`),
  projectToolOptions: (key) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/tools/options`),
  linkProjectTools: (key, b) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/tools`, b),
  connectProjectTools: (key) => request('POST', `/rest/trackr/1.0/project/${enc(key)}/tools/connect`),
  timeline: (key, { done = true } = {}) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/timeline${done ? '' : '?done=false'}`),
  cumulativeFlow: (key, days) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/reports/cumulative-flow?days=${days}`),
  controlChart: (key, days) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/reports/control-chart?days=${days}`),
  projectNotifications: (key) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/notifications`),
  saveProjectNotifications: (key, b) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/notifications`, b),
  bulk: (b) => request('POST', '/rest/trackr/1.0/bulk', b),
  bulkOptions: (issues) => request('POST', '/rest/trackr/1.0/bulk/options', { issues }),
  auditLog: (o) => request('GET', `/rest/trackr/1.0/audit?${new URLSearchParams(o)}`),
  auditCsv: async (o) => {
    const res = await fetch(`/rest/trackr/1.0/audit?${new URLSearchParams({ ...o, format: 'csv' })}`, { headers: { authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new ApiError(res.status, 'Could not download the audit log');
    return res.blob();
  },
  permissionScheme: (key) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/permissions`),
  savePermissionScheme: (key, permissions, grants) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/permissions`, { permissions, ...(grants ? { grants } : {}) }),
  securityLevels: (key) => request('GET', `/rest/trackr/1.0/project/${enc(key)}/security-levels`),
  createSecurityLevel: (key, b) => request('POST', `/rest/trackr/1.0/project/${enc(key)}/security-levels`, b),
  updateSecurityLevel: (key, id, b) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/security-levels/${enc(id)}`, b),
  deleteSecurityLevel: (key, id, moveTo) => request('DELETE', `/rest/trackr/1.0/project/${enc(key)}/security-levels/${enc(id)}${moveTo ? `?moveTo=${enc(moveTo)}` : ''}`),
  workflow: (key, type = '') => request('GET', `/rest/trackr/1.0/project/${enc(key)}/workflow${type ? `?issueType=${enc(type)}` : ''}`),
  saveWorkflow: (key, b) => request('PUT', `/rest/trackr/1.0/project/${enc(key)}/workflow`, b),
  resetWorkflow: (key, type = '', moves) => request('DELETE', `/rest/trackr/1.0/project/${enc(key)}/workflow?issueType=${enc(type)}${moves ? `&moves=${enc(JSON.stringify(moves))}` : ''}`),
  transitions: (key) => request('GET', `${A}/issue/${enc(key)}/transitions`),
  transition: (key, statusId, { fields, comment } = {}) => request('POST', `${A}/issue/${enc(key)}/transitions`, {
    transition: { id: String(statusId) }, ...(fields ? { fields } : {}), ...(comment ? { update: { comment: [{ add: { body: comment } }] } } : {}),
  }),
  comments: (key) => request('GET', `${A}/issue/${enc(key)}/comment`),
  addComment: (key, body, attachmentIds) => request('POST', `${A}/issue/${enc(key)}/comment`, { body, ...(attachmentIds?.length ? { attachmentIds } : {}) }),
  // fields a project uses, components, versions, custom fields
  fieldConfig: (key) => request('GET', `${A}/project/${enc(key)}/fieldconfig`),
  saveFieldConfig: (key, fields) => request('PUT', `${A}/project/${enc(key)}/fieldconfig`, { fields }),
  saveScreens: (key, screens, editScreens) => request('PUT', `${A}/project/${enc(key)}/fieldconfig`, { screens, ...(editScreens ? { editScreens } : {}) }),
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
  filters: (projectKey) => request('GET', `${A}/filter${projectKey ? `?projectKey=${encodeURIComponent(projectKey)}` : ''}`),
  filter: (id) => request('GET', `${A}/filter/${id}`),
  starredFilters: () => request('GET', `${A}/filter/favourite`),
  createFilter: (b) => request('POST', `${A}/filter`, b),
  updateFilter: (id, b) => request('PUT', `${A}/filter/${id}`, b),
  starFilter: (id, on) => request(on ? 'PUT' : 'DELETE', `${A}/filter/${id}/favourite`),
  deleteFilter: (id) => request('DELETE', `${A}/filter/${id}`),
  // project access: open / limited / private, and members with a role
  projectAccess: (key) => request('GET', `/rest/trackr/1.0/project/${key}/access`),
  setProjectAccess: (key, access) => request('PUT', `/rest/trackr/1.0/project/${key}/access`, { access }),
  setProjectMember: (key, accountId, role) => request('PUT', `/rest/trackr/1.0/project/${key}/access/members/${accountId}`, { role }),
  removeProjectMember: (key, accountId) => request('DELETE', `/rest/trackr/1.0/project/${key}/access/members/${accountId}`),
  setProjectGroup: (key, groupId, role) => request('PUT', `/rest/trackr/1.0/project/${key}/access/groups/${groupId}`, { role }),
  removeProjectGroup: (key, groupId) => request('DELETE', `/rest/trackr/1.0/project/${key}/access/groups/${groupId}`),
  // people who can be given a project's issues (those who may work on them)
  assignable: (projectKey) => request('GET', `/rest/api/3/user/assignable/search?project=${encodeURIComponent(projectKey)}&maxResults=1000`),
  // orgs, teams and groups
  groups: () => request('GET', '/rest/trackr/1.0/groups'),
  group: (id) => request('GET', `/rest/trackr/1.0/groups/${id}`),
  createGroup: (b) => request('POST', '/rest/trackr/1.0/groups', b),
  updateGroup: (id, b) => request('PUT', `/rest/trackr/1.0/groups/${id}`, b),
  deleteGroup: (id) => request('DELETE', `/rest/trackr/1.0/groups/${id}`),
  addGroupMember: (id, accountId) => request('PUT', `/rest/trackr/1.0/groups/${id}/members/${accountId}`),
  removeGroupMember: (id, accountId) => request('DELETE', `/rest/trackr/1.0/groups/${id}/members/${accountId}`),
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
  dashboards: (projectKey) => request('GET', `${A}/dashboard${projectKey ? `?projectKey=${encodeURIComponent(projectKey)}` : ''}`),
  dashboard: (id) => request('GET', `${A}/dashboard/${id}`),
  createDashboard: (b) => request('POST', `${A}/dashboard`, b),
  updateDashboard: (id, b) => request('PUT', `${A}/dashboard/${id}`, b),
  copyDashboard: (id, name) => request('POST', `${A}/dashboard/${id}/copy`, { name }),
  deleteDashboard: (id) => request('DELETE', `${A}/dashboard/${id}`),
  statTypes: () => request('GET', '/rest/gadget/1.0/stattypes'),
  gadget: (path, params) => request('GET', `/rest/gadget/1.0/${path}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''))}`),
  rank: (issues, { before, after }) => request('PUT', `${G}/issue/rank`, { issues, ...(before ? { rankBeforeIssue: before } : { rankAfterIssue: after }) }),
};

const DOC = '/rest/docs/1.0';
const qs = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')); const t = p.toString(); return t ? `?${t}` : ''; };
/** Docs (Trackr's Confluence): spaces, pages, versions, comments, files. */
export const docsApi = {
  overview: () => request('GET', `${DOC}/overview`),
  spaces: (archived) => request('GET', `${DOC}/spaces${archived ? '?archived=true' : ''}`),
  space: (key) => request('GET', `${DOC}/spaces/${enc(key)}`),
  createSpace: (b) => request('POST', `${DOC}/spaces`, b),
  updateSpace: (key, b) => request('PUT', `${DOC}/spaces/${enc(key)}`, b),
  deleteSpace: (key) => request('DELETE', `${DOC}/spaces/${enc(key)}`),
  watchSpace: (key, on) => request('POST', `${DOC}/spaces/${enc(key)}/watch`, { on }),
  spaceAccess: (key) => request('GET', `${DOC}/spaces/${enc(key)}/access`),
  setSpaceAccess: (key, access) => request('PUT', `${DOC}/spaces/${enc(key)}/access`, { access }),
  setSpaceMember: (key, accountId, role) => request('PUT', `${DOC}/spaces/${enc(key)}/access/members/${enc(accountId)}`, { role }),
  removeSpaceMember: (key, accountId) => request('DELETE', `${DOC}/spaces/${enc(key)}/access/members/${enc(accountId)}`),
  setSpaceGroup: (key, groupId, role) => request('PUT', `${DOC}/spaces/${enc(key)}/access/groups/${enc(groupId)}`, { role }),
  removeSpaceGroup: (key, groupId) => request('DELETE', `${DOC}/spaces/${enc(key)}/access/groups/${enc(groupId)}`),
  tree: (key) => request('GET', `${DOC}/spaces/${enc(key)}/tree`),
  blog: (key) => request('GET', `${DOC}/spaces/${enc(key)}/blog`),
  followBlog: (key, on) => request('POST', `${DOC}/spaces/${enc(key)}/blog/follow`, { on }),
  newFeedToken: () => request('POST', `${DOC}/feed-token`),
  spaceAnalytics: (key, days) => request('GET', `${DOC}/spaces/${enc(key)}/analytics?days=${days}`),
  pageAnalytics: (id, days) => request('GET', `${DOC}/pages/${id}/analytics?days=${days}`),
  trash: (key) => request('GET', `${DOC}/spaces/${enc(key)}/trash`),
  labels: (key) => request('GET', key ? `${DOC}/spaces/${enc(key)}/labels` : `${DOC}/labels`),
  templates: (space) => request('GET', `${DOC}/templates${qs({ space })}`),
  saveTemplate: (b) => request('POST', `${DOC}/templates`, b),
  deleteTemplate: (id) => request('DELETE', `${DOC}/templates/${enc(id)}`),
  search: (o) => request('GET', `${DOC}/search${qs(o)}`),
  page: (id, view = true) => request('GET', `${DOC}/pages/${id}${view ? '' : '?view=false'}`),
  createPage: (b) => request('POST', `${DOC}/pages`, b),
  updatePage: (id, b) => request('PUT', `${DOC}/pages/${id}`, b),
  deletePage: (id) => request('DELETE', `${DOC}/pages/${id}`),
  restorePage: (id) => request('POST', `${DOC}/pages/${id}/restore`),
  purgePage: (id) => request('DELETE', `${DOC}/pages/${id}/purge`),
  children: (id) => request('GET', `${DOC}/pages/${id}/children`),
  movePage: (id, b) => request('POST', `${DOC}/pages/${id}/move`, b),
  copyPage: (id, b) => request('POST', `${DOC}/pages/${id}/copy`, b),
  draft: (id) => request('GET', `${DOC}/pages/${id}/draft`),
  saveDraft: (id, b) => request('PUT', `${DOC}/pages/${id}/draft`, b),
  discardDraft: (id) => request('DELETE', `${DOC}/pages/${id}/draft`),
  editing: (id) => request('POST', `${DOC}/pages/${id}/editing`),
  stopEditing: (id) => request('DELETE', `${DOC}/pages/${id}/editing`),
  versions: (id) => request('GET', `${DOC}/pages/${id}/versions`),
  version: (id, n) => request('GET', `${DOC}/pages/${id}/versions/${n}`),
  restoreVersion: (id, n) => request('POST', `${DOC}/pages/${id}/versions/${n}/restore`),
  setLabels: (id, labels) => request('PUT', `${DOC}/pages/${id}/labels`, { labels }),
  like: (id, on) => request('POST', `${DOC}/pages/${id}/like`, { on }),
  star: (id, on) => request('POST', `${DOC}/pages/${id}/star`, { on }),
  watch: (id, on) => request('POST', `${DOC}/pages/${id}/watch`, { on }),
  setRestrictions: (id, b) => request('PUT', `${DOC}/pages/${id}/restrictions`, b),
  comments: (id) => request('GET', `${DOC}/pages/${id}/comments`),
  addComment: (id, b) => request('POST', `${DOC}/pages/${id}/comments`, b),
  editComment: (cid, body) => request('PUT', `${DOC}/comments/${cid}`, { body }),
  deleteComment: (cid) => request('DELETE', `${DOC}/comments/${cid}`),
  resolveComment: (cid, resolved) => request('POST', `${DOC}/comments/${cid}/resolve`, { resolved }),
  attachments: (id) => request('GET', `${DOC}/pages/${id}/attachments`),
  upload: (id, files) => { const fd = new FormData(); [...files].forEach((f) => fd.append('file', f)); return request('POST', `${DOC}/pages/${id}/attachments`, fd); },
  deleteAttachment: (aid) => request('DELETE', `${DOC}/attachments/${aid}`),
  pageIssues: (id) => request('GET', `${DOC}/pages/${id}/issues`),
  linkIssue: (id, key, kind = 'link') => request('POST', `${DOC}/pages/${id}/issues`, { key, kind }),
  unlinkIssue: (id, key) => request('DELETE', `${DOC}/pages/${id}/issues/${enc(key)}`),
  issuePages: (key) => request('GET', `${DOC}/issue/${enc(key)}/pages`),
};
