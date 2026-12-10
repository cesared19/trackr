// A project's field settings (which fields it uses, for which issue types), its components, versions and own fields.
import { useEffect, useState } from 'react';
import { api } from './api.js';

const cache = new Map();
const listeners = new Set();

export function loadFieldMeta(projectKey, { fresh = false } = {}) {
  if (!projectKey) return Promise.resolve(null);
  const hit = cache.get(projectKey);
  if (hit && !fresh && Date.now() - hit.at < 30_000) return hit.promise;
  const promise = api.fieldConfig(projectKey).catch(() => null);
  cache.set(projectKey, { at: Date.now(), promise });
  return promise;
}
/** After changing settings, components or versions: every open screen reloads them. */
export function fieldMetaChanged(projectKey) {
  cache.delete(projectKey);
  listeners.forEach((fn) => fn(projectKey));
}

export function useFieldMeta(projectKey) {
  const [meta, setMeta] = useState(null);
  useEffect(() => {
    let live = true;
    const load = (fresh) => loadFieldMeta(projectKey, { fresh }).then((m) => live && setMeta(m));
    load(false);
    const on = (k) => { if (k === projectKey) load(true); };
    listeners.add(on);
    return () => { live = false; listeners.delete(on); };
  }, [projectKey]);
  return meta;
}

/** Whether a field is on for this issue type. Unknown settings (meta not loaded) show the field. */
export function uses(meta, id, type) {
  const f = meta?.fields.find((x) => x.id === id);
  if (!f) return !meta;
  return f.on && (!f.types || f.types.includes(type));
}
export const isRequired = (meta, id, type) => uses(meta, id, type) && !!meta?.fields.find((x) => x.id === id)?.required;
export const customFieldsFor = (meta, type) => (meta?.custom ?? []).filter((c) => c.on && (!c.types || c.types.includes(type)));
export const severityOptions = (meta) => meta?.fields.find((x) => x.id === 'severity')?.options ?? [];

/** "2w 4d 6h 45m" style, as Jira writes durations (1d = 8h, 1w = 5d). */
export function validDuration(s) {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v) return true;
  return /^(\d+(\.\d+)?)$/.test(v) || /^(\s*\d+(\.\d+)?\s*[wdhm]\s*)+$/.test(v);
}
