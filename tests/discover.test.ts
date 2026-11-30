/** Checks metadata request scope and review CLI diagnostics using simulated Salesforce reads and authorization failures. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverScenario, type MetadataReader } from '../src/metadata/discover.ts';

test('live setup captures authenticated context and never replaces an existing approval', async () => {
  const root = await mkdtemp(join(tmpdir(), 'target-setup-'));
  const origin = 'https://fixture.my.salesforce.com';
  const fixture = 'metadata/dev-ui.json';
  const cli = fileURLToPath(new URL('../src/runner/app-fixture-cli.ts', import.meta.url));
  const run = (user: string, instanceUrl = origin) => {
    const mock = `import { Org } from ${JSON.stringify(import.meta.resolve('@salesforce/core'))};
      Org.create = async () => ({ getConnection: () => ({instanceUrl:${JSON.stringify(instanceUrl)}, version:'60.0', request: async path => {
        if(path.endsWith('/userinfo')) return {organization_id:'fixture-org',user_id:${JSON.stringify(user)},locale:'fr_CA'};
        if(path.includes('/apps?')) return {apps:[{developerName:'Example',appId:'abc'}]};
        if(path.includes('/apps/abc?')) return {developerName:'Example',label:'Example',navItems:[{objectApiName:'Account'}]};
        throw Error('Unexpected request');
      }}) });`;
    return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, cli, '--setup', '--org', 'dev-ui', '--app', 'Example', '--fixture', fixture, '--origin', origin], { cwd: root, encoding: 'utf8' });
  };
  try {
    await mkdir(join(root, 'metadata'));
    assert.equal(run('tester', 'https://wrong.my.salesforce.com').status, 1);
    assert.deepEqual(await readdir(join(root, 'metadata')), []);
    const first = run('tester');
    assert.equal(first.status, 0, first.stderr);
    const bytes = await readFile(join(root, fixture), 'utf8');
    assert.deepEqual(JSON.parse(bytes), { schemaVersion: 2, context: { org: 'fixture-org', principal: 'tester', locale: 'fr_CA' }, objects: ['Account'] });
    assert.equal((await readFile(join(root, 'metadata/dev-ui.origin.txt'), 'utf8')).trim(), origin);
    assert.equal(run('tester').status, 0);
    assert.match(run('different-user').stderr, /Fixture target differs/);
    assert.equal(await readFile(join(root, fixture), 'utf8'), bytes);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('only describes scenario objects and reads each requested record-type picklist once', async () => {
  const calls: string[] = [];
  const reader: MetadataReader = {
    async identity() { return { org: 'fixture', principal: 'tester', locale: 'en_US' }; },
    async describe(object) {
      calls.push(object);
      return { createable: true, recordTypeInfos: [{ name: 'Sales', recordTypeId: 'sales', defaultRecordTypeMapping: true }], fields: [{ name: 'StageName', label: 'Stage', type: 'picklist', createable: true }] };
    },
    async picklist(...args) { calls.push(args.join('/')); return ['Won']; }
  };
  const steps = ['first', 'second'].map(alias => ({ action: 'create', object: 'Opportunity', as: alias, fields: { StageName: 'Won' } }));
  const scenario = { schemaVersion: 1, name: 'Stages', steps };
  const { snapshot } = await discoverScenario(scenario, reader);
  assert.deepEqual(Object.keys(snapshot.objects), ['Opportunity']);
  assert.deepEqual(calls, ['Opportunity', 'Opportunity/sales/StageName']);
  steps[1].fields.StageName = 'Invalid';
  await assert.rejects(discoverScenario(scenario, reader), /Step 2.*invalid picklist/);
});

test('live review explains both modes and preserves local plans on authentication failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'review-auth-'));
  const plans = join(directory, 'test-plans');
  const cli = fileURLToPath(new URL('../src/runner/discover-cli.ts', import.meta.url));
  const mock = `import { Org } from ${JSON.stringify(import.meta.resolve('@salesforce/core'))};
    Org.create = async () => ({ getConnection: () => ({ request: async () => {
      throw Object.assign(new Error('private SDK detail'), {errorCode: 'Bad_OAuth_Token'});
    } }) });`;
  try {
    await writeFile(join(directory, 'sample.txt'), 'Create a Project named "Example".');
    await mkdir(plans);
    const baseline = join(plans, 'sample.json');
    await writeFile(baseline, '{"baseline":true}\n');
    for (const withId of [false, true]) {
      const args = ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, cli, '--org', 'dev-ui', '--scenario', 'sample.txt'];
      if (withId) args.push('--test-id', 'sample');
      const result = spawnSync(process.execPath, args, { cwd: directory, encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.match(result.stdout, /^\[INFO\] Live review: parse sample.txt.*Salesforce metadata in dev-ui/);
      assert.match(result.stdout, withId ? /prepare or compare local plan sample/ : /No local plan will be written/);
      assert.match(result.stderr, /^\[ERROR\] Salesforce authentication failed for dev-ui while reading user identity \(Bad_OAuth_Token\).*Reauthorize/);
      assert.doesNotMatch(result.stderr, /private SDK detail/);
      assert.deepEqual(await readdir(plans), ['sample.json']);
      assert.equal(await readFile(baseline, 'utf8'), '{"baseline":true}\n');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});