// Who the current request is for, wherever the code is (serializers, helpers) without passing it down: set when a
// request is authenticated. Used to leave out what that person may not see, such as links to private projects.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();
/** Express middleware: gives each request its own slot. */
export const viewerScope = (_req, _res, next) => store.run({ user: null }, next);
export const setViewer = (user) => { const s = store.getStore(); if (s) s.user = user; };
/** Runs `fn` as if `user` had made the request (background work such as incoming email), with fresh per-request caches. */
export const runAs = (user, fn) => store.run({ user }, fn);
/** The signed-in person of the request being handled, or null (background jobs, tests without a request). */
export const currentViewer = () => store.getStore()?.user ?? null;
/** A map that lives as long as the request being handled (a fresh one outside requests): for per-request caches. */
export function requestCache(name) {
  const s = store.getStore();
  if (!s) return new Map();
  s[name] ??= new Map();
  return s[name];
}
/** Runs `fn` with notification emails left out (bulk changes with "send notifications" off); webhooks still go. */
export function muteEmails(fn) {
  const s = store.getStore();
  if (!s) return store.run({ user: null, muteEmails: true }, fn);
  const was = s.muteEmails;
  s.muteEmails = true;
  try { return fn(); } finally { s.muteEmails = was; }
}
export const emailsMuted = () => !!store.getStore()?.muteEmails;
