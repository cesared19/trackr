import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Who can be assigned issues in a project: the people who may work on them (project access, roles and groups).
// Kept for a minute per project so opening issues one after another doesn't ask each time.
const cache = new Map();
const TTL = 60_000;

export function loadAssignable(projectKey) {
  const hit = cache.get(projectKey);
  if (hit && Date.now() - hit.at < TTL) return hit.promise;
  const promise = api.assignable(projectKey).then((users) => new Set(users.map((u) => u.accountId)));
  promise.catch(() => cache.delete(projectKey));
  cache.set(projectKey, { at: Date.now(), promise });
  return promise;
}
export const forgetAssignable = () => cache.clear();

/** A Set of account ids, or null while loading (or when it can't be known: then everyone is offered). */
export function useAssignable(projectKey) {
  const [ids, setIds] = useState(null);
  useEffect(() => {
    if (!projectKey) { setIds(null); return undefined; }
    let live = true;
    loadAssignable(projectKey).then((s) => live && setIds(s)).catch(() => live && setIds(null));
    return () => { live = false; };
  }, [projectKey]);
  return ids;
}
