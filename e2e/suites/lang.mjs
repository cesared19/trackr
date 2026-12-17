// One language setting (Profile → Language): Trackr's screens, Stock and Insights follow it; a browser set to
// Spanish alone changes nothing. In Spanish, what goes to the server stays the same (statuses, priorities, JQL).
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, locale: 'es-ES', extraHTTPHeaders: { 'Accept-Language': 'es-ES,es;q=0.9' } });
const p = await ctx.newPage(); p.setDefaultTimeout(30000);
p.on('pageerror', (e) => errs.push(e.message));
const rest = (method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);
const stock = () => p.frameLocator('iframe[title*="SparkStock"]'); // "Stock (SparkStock)", "Inventario (SparkStock)"

await p.goto(`${B}/login`); await p.getByLabel('Email').fill('bob@x.io'); await p.getByLabel('Password').fill('password2');
await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
const me = (await rest('GET', '/rest/api/2/myself')).body;
const stockOn = (await rest('GET', '/rest/sparkstock/1.0/config')).body?.status === 'ready';

try {
  await step('a browser in Spanish alone: Trackr, Stock and Insights stay in English', async () => {
    await p.goto(`${B}/projects`);
    await p.getByRole('heading', { name: 'Projects' }).waitFor();
    if (stockOn) {
      await p.goto(`${B}/stock`);
      await stock().getByText(/My devices/).waitFor();
      if (await stock().getByRole('button', { name: 'ES', exact: true }).count()) throw new Error('Stock still has its own language switch');
    }
    await p.goto(`${B}/projects/SDCB/insights`);
    await p.locator('.insights').getByRole('button', { name: 'Menu', exact: true }).waitFor();
  });

  await step('Bob picks Español in his profile; Trackr reloads in Spanish', async () => {
    await p.goto(`${B}/profile/preferences`);
    await p.getByRole('heading', { name: 'Language' }).waitFor();
    await Promise.all([p.waitForEvent('load'), p.getByRole('radio', { name: 'Español' }).click()]);
    await p.getByRole('heading', { name: 'Idioma' }).waitFor();
    await p.getByRole('radio', { name: 'Español' }).isChecked() || (() => { throw new Error('Español not chosen'); })();
    await p.locator('.topnav-links').getByRole('button', { name: 'Crear', exact: true }).waitFor();
    const nav = await p.locator('.topnav-links').innerText();
    for (const x of ['Tu trabajo', 'Proyectos', 'Crear']) if (!nav.includes(x)) throw new Error(`top bar: ${nav}`);
    await p.screenshot({ path: `${D}/lang-1-profile.png` });
  });

  await step('the project in Spanish: sidebar, board, dates', async () => {
    await p.goto(`${B}/projects/SDCB/summary`);
    await p.getByRole('heading', { name: 'Resumen', exact: true }).waitFor();
    const side = p.getByRole('complementary', { name: 'Proyecto' });
    for (const x of ['Cronograma', 'Backlog', 'Sprint activo', 'Calendario', 'Lista', 'Informes']) await side.getByRole('link', { name: x, exact: true }).waitFor();
    await p.screenshot({ path: `${D}/lang-2-summary.png` });
    await p.goto(`${B}/projects/SDCB/board`);
    await p.getByRole('heading', { name: /Sprint|Tablero/ }).first().waitFor();
    await p.locator('.board-col-head').filter({ hasText: /^Por hacer/ }).first().waitFor(); // the To Do column
    await p.screenshot({ path: `${D}/lang-3-board.png` });
  });

  await step('a filter by status in Spanish still searches the real status', async () => {
    await p.goto(`${B}/projects/SDCB/issues`);
    await p.getByRole('button', { name: 'Básica' }).click();
    await p.locator('.basic-bar [role=combobox]').filter({ hasText: 'Estado: todos' }).click();
    await p.getByRole('option', { name: 'En curso', exact: true }).click();
    await p.getByRole('button', { name: 'Buscar', exact: true }).click();
    await p.waitForFunction(() => /status = "?In Progress"?/i.test(new URL(location.href).searchParams.get('jql') ?? '') || /status = "?In Progress"?/i.test(document.body.innerText));
  });

  await step('an issue created in Spanish keeps English values on the server', async () => {
    await p.goto(`${B}/projects/SDCB/board`);
    await p.locator('.topnav-links').getByRole('button', { name: 'Crear', exact: true }).click();
    const d = p.getByRole('dialog', { name: 'Crear incidencia' });
    await d.getByLabel('Resumen').fill('Prueba en español');
    await d.getByRole('combobox', { name: 'Prioridad' }).click();
    await p.getByRole('option', { name: /\bAlta$/ }).click();
    await d.getByRole('button', { name: 'Crear', exact: true }).click();
    await p.getByText(/Se ha creado la incidencia/).waitFor();
    const r = (await rest('GET', `/rest/api/2/search?jql=${encodeURIComponent('summary ~ "Prueba en español"')}`)).body;
    const i = r.issues[0];
    if (i?.fields.priority.name !== 'High') throw new Error(JSON.stringify(i?.fields.priority));
  });

  await step('Stock and Insights follow it, with no switches of their own', async () => {
    if (stockOn) {
      await p.goto(`${B}/stock`);
      await stock().getByText(/Mis dispositivos/).waitFor();
      await p.screenshot({ path: `${D}/lang-4-stock.png` });
    }
    await p.goto(`${B}/projects/SDCB/insights`);
    const ins = p.locator('.insights');
    await ins.getByRole('button', { name: 'Menú', exact: true }).click();
    if (await ins.getByText('Idioma').count()) throw new Error('Insights still has its own language menu');
    await ins.getByRole('menuitem', { name: /Personalizar/ }).click();
    await p.getByRole('dialog', { name: 'Personalizar' }).waitFor();
    if (await p.getByRole('radiogroup', { name: 'Idioma' }).count()) throw new Error('Insights still has its own language setting');
  });

  await step('a server error comes in Spanish', async () => {
    await p.goto(`${B}/browse/NOPE-1`);
    await p.getByText(/La incidencia no existe|no se encontr/i).first().waitFor();
  });

  await step('back to English from the profile', async () => {
    await p.goto(`${B}/profile/preferences`);
    await Promise.all([p.waitForEvent('load'), p.getByRole('radio', { name: 'English' }).click()]);
    await p.getByRole('heading', { name: 'Language' }).waitFor();
    if (stockOn) { await p.goto(`${B}/stock`); await stock().getByText(/My devices/).waitFor(); }
  });
} finally {
  await rest('PUT', `/rest/api/2/user/${me.accountId}`, { language: 'en' }); // never leave Bob in Spanish for the next suites
}
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors');
await b.close();
if (failed || errs.length) { console.log(failed, 'FAILED'); process.exit(1); }
