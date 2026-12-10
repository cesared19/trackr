// Admin: move issues over from Jira. The browser sends the CSV text; preview first, then import.
import express, { Router } from 'express';
import { authenticate, requireAdmin } from '../auth.js';
import { HttpError } from '../db.js';
import { analyze, importJira } from '../jiraImport.js';

export const importer = Router();
// Jira exports of a few thousand issues run to tens of MB; this router is mounted before the app's 2 MB body limit
importer.use(express.json({ limit: '200mb' }));
importer.use(authenticate, requireAdmin);

const csvOf = (req) => {
  const csv = req.body?.csv;
  if (typeof csv !== 'string' || !csv.trim()) throw new HttpError(400, 'Choose the CSV file you exported from Jira.');
  return csv;
};

importer.post('/jira/preview', (req, res) => res.json(analyze(csvOf(req))));
importer.post('/jira', (req, res) => {
  const { people, projects, updateExisting } = req.body ?? {};
  res.json(importJira(csvOf(req), { people: people ?? {}, projects: projects ?? {}, actorId: req.user.id, updateExisting: !!updateExisting }));
});
