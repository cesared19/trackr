// Where the suites find Trackr and where they put screenshots. e2e/run.mjs sets these; run a suite on its own against
// a server you started yourself with E2E_BASE=http://localhost:8115 node e2e/suites/perm.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const B = (process.env.E2E_BASE ?? 'http://localhost:8115').replace(/\/+$/, '');
export const WS = B.replace(/^http/, 'ws');
const suite = path.basename(process.argv[1] ?? 'suite', '.mjs');
/** This suite's folder for screenshots and files (e2e/out/<suite> unless E2E_OUT says otherwise). */
export const D = process.env.E2E_OUT ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', suite);
fs.mkdirSync(D, { recursive: true });
/** The Google service-account key the mock directory accepts (written by run.mjs). */
export const SA_KEY = process.env.E2E_SA_KEY ?? path.join(D, '..', 'sa-key.json');
/** The repository root, for files the suites load (e.g. the mobile app's page). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
