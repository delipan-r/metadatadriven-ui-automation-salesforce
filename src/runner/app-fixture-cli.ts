/** Refreshes the names-only offline inventory from a Lightning app's configured object tabs. */
import { Org } from '@salesforce/core';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { apiName, inventorySchema, snapshotSchema } from '../metadata/snapshot.ts';

/** Uses --org and --app to replace --fixture atomically after checking its org, user and locale. */
async function main() {
  const { values } = parseArgs({ options: { org: { type: 'string' }, app: { type: 'string' }, fixture: { type: 'string' } } });
  if (!values.org || !values.app || !values.fixture) throw new Error('Provide --org, --app (developer name) and --fixture');
  const existing = z.union([inventorySchema, snapshotSchema]).parse(JSON.parse(await readFile(values.fixture, 'utf8')));
  const connection = (await Org.create({ aliasOrUsername: values.org })).getConnection();
  const base = `/services/data/v${connection.version}/ui-api`;
  const identity = z.object({ organization_id: z.string(), user_id: z.string(), locale: z.string() }).parse(await connection.request('/services/oauth2/userinfo'));
  if (identity.organization_id !== existing.context.org || identity.user_id !== existing.context.principal || identity.locale !== existing.context.locale) throw new Error('Fixture target differs from the authenticated org, user or locale');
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
  const snapshot = inventorySchema.parse({ schemaVersion: 2, context: existing.context, objects: [...names].sort() });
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