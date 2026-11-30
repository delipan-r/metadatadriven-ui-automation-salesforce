/** Refreshes the names-only offline inventory from a Lightning app's configured object tabs. */
import { Org } from '@salesforce/core';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { apiName, inventorySchema, snapshotSchema } from '../metadata/snapshot.ts';

/** Reads an optional local pin. Only a genuinely missing file can be initialized. */
async function readOptional(path: string) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

/** Refreshes a pinned inventory, or creates missing pins for the approved dev-ui origin in setup mode. */
async function main() {
  const { values } = parseArgs({ options: { org: { type: 'string' }, app: { type: 'string' }, fixture: { type: 'string' }, setup: { type: 'boolean' }, origin: { type: 'string' } } });
  if (!values.org || !values.app || !values.fixture) throw new Error('Provide --org, --app (developer name) and --fixture');
  const originPath = 'metadata/dev-ui.origin.txt';
  if (values.setup && (values.org !== 'dev-ui' || values.fixture !== 'metadata/dev-ui.json' || !values.origin || !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.my\.salesforce\.com$/.test(values.origin))) {
    throw new Error('Setup requires dev-ui, metadata/dev-ui.json and --origin with the approved HTTPS My Domain only (no path, query or trailing slash).');
  }
  const existingText = values.setup ? await readOptional(values.fixture) : await readFile(values.fixture, 'utf8');
  const existing = existingText === undefined ? undefined : z.union([inventorySchema, snapshotSchema]).parse(JSON.parse(existingText));
  const storedOrigin = values.setup ? await readOptional(originPath) : undefined;
  if (storedOrigin !== undefined && storedOrigin.trim() !== values.origin) throw new Error('Existing origin differs from the approved origin; local pins retained.');
  const connection = (await Org.create({ aliasOrUsername: values.org })).getConnection();
  if (values.setup && connection.instanceUrl !== values.origin) throw new Error('Authenticated instance differs from the approved origin; local pins retained.');
  const base = `/services/data/v${connection.version}/ui-api`;
  const identity = z.object({ organization_id: z.string(), user_id: z.string(), locale: z.string() }).parse(await connection.request('/services/oauth2/userinfo'));
  const context = inventorySchema.shape.context.parse({ org: identity.organization_id, principal: identity.user_id, locale: identity.locale });
  if (existing && (context.org !== existing.context.org || context.principal !== existing.context.principal || context.locale !== existing.context.locale)) throw new Error('Fixture target differs from the authenticated org, user or locale');
  if (values.setup && existing) {
    inventorySchema.parse(existing);
    if (storedOrigin === undefined) await writeFile(originPath, values.origin + '\n', { flag: 'wx', mode: 0o600 });
    console.log('Authenticated target matches the local inventory. Existing pins retained.');
    return;
  }
  const query = '?formFactor=Large&userCustomizations=false';
  const directory = z.object({ apps: z.array(z.object({ developerName: z.string(), appId: z.string() })) }).parse(await connection.request(`${base}/apps${query}`));
  const matches = directory.apps.filter(app => app.developerName === values.app);
  if (matches.length !== 1) throw new Error('Expected exactly one accessible Lightning app with the supplied developer name');
  const app = z.object({ developerName: z.string(), label: z.string(), navItems: z.array(z.object({ objectApiName: apiName.nullish(), pageReference: z.object({ type: z.string(), attributes: z.object({ objectApiName: apiName.optional() }).passthrough() }).nullish() })) }).parse(await connection.request(`${base}/apps/${encodeURIComponent(matches[0].appId)}${query}`));
  if (app.developerName !== values.app) throw new Error('Salesforce returned a different app');
  const names = new Set<string>();
  for (const item of app.navItems) {
    if (item.objectApiName) names.add(item.objectApiName);
    else if (item.pageReference?.type === 'standard__objectPage') names.add(apiName.parse(item.pageReference.attributes.objectApiName));
  }
  if (!names.size) throw new Error('No accessible object tabs found; fixture unchanged');
  const snapshot = inventorySchema.parse({ schemaVersion: 2, context, objects: [...names].sort() });
  if (values.setup) {
    if (storedOrigin === undefined) await writeFile(originPath, values.origin + '\n', { flag: 'wx', mode: 0o600 });
    await writeFile(values.fixture, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(`Captured the authenticated target and ${names.size} configured object tabs. No Salesforce records changed.`);
    return;
  }
  const temporary = `${values.fixture}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, values.fixture);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(`${app.label}: wrote ${names.size} configured object tabs to ${values.fixture}: ${[...names].join(', ')}`);
}

main().catch(error => { console.error(`[ERROR] ${error instanceof Error ? error.message : 'App metadata refresh failed'}`); process.exitCode = 1; });