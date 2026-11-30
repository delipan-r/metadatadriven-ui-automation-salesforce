/** Uses temporary baselines and simulated discovery to test migration, compatible refresh and refusal on intent drift. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareForRun, prepareTest } from '../src/runner/prepare.ts';
import type { MetadataReader } from '../src/metadata/discover.ts';
import { parseEnglish } from '../src/runner/scenario-input.ts';

test('migrates repeated legacy rows without merging away drift or later fields', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'locator-migration-'));
  const path = join(directory, 'migration.json');
  const reader: MetadataReader = {
    async identity() { return { org: 'org', principal: 'user', locale: 'en' }; },
    async describe() { return { createable: true, recordTypeInfos: [{ name: 'Master', defaultRecordTypeMapping: true, recordTypeId: 'master' }], fields: ['Name', 'Status__c'].map(name => ({ name, type: name === 'Name' ? 'string' : 'picklist', label: name, createable: true })) }; },
    async picklist() { return ['Open']; }
  };
  const { scenario } = parseEnglish('Create a Project named "First".\nCreate a Project named "Second" with status "Open".', 'Migration');
  const name = { kind: 'text', label: 'Old label' };
  const legacy = { version: 1, id: 'migration', intent: { context: await reader.identity(), steps: scenario.steps, recordTypes: ['Master', 'Master'] }, locators: [{ Name: { ...name } }, { Name: name, Status__c: { kind: 'picklist', label: 'Status' } }] };
  /** Rechecks the migration fixture under the same prior-review requirement as Save. */
  const run = () => prepareForRun('migration', scenario, reader, directory, true);
  try {
    legacy.locators[0].Name.kind = 'lookup';
    const incompatible = JSON.stringify(legacy);
    await writeFile(path, incompatible);
    await assert.rejects(run(), /review required/);
    assert.equal(await readFile(path, 'utf8'), incompatible);
    legacy.locators[0].Name.kind = 'text';
    await writeFile(path, JSON.stringify(legacy));
    const { status, plan } = await run();
    assert.equal(status, 'refreshed');
    assert.equal(plan.version, 3);
    assert.deepEqual(plan.intent, { context: legacy.intent.context, steps: legacy.intent.steps, recordType: 'Master' });
    assert.deepEqual(plan.locators, { D_Project__c: { Name: { kind: 'text', label: 'Name' }, Status__c: { kind: 'picklist', label: 'Status__c' } } });
    assert.equal((await run()).status, 'unchanged');
    const versionTwo = { ...legacy, version: 2, locators: plan.locators };
    versionTwo.intent.recordTypes[1] = 'Other';
    const mismatched = JSON.stringify(versionTwo);
    await writeFile(path, mismatched);
    await assert.rejects(run(), /review required/);
    assert.equal(await readFile(path, 'utf8'), mismatched);
    versionTwo.intent.recordTypes[1] = 'Master';
    await writeFile(path, JSON.stringify(versionTwo));
    assert.deepEqual((await run()).plan, plan);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('named parent syntax preserves reviewed IDs but cannot silently change parents', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'named-parent-'));
  const reader: MetadataReader = {
    async identity() { return { org: 'test', principal: 'tester', locale: 'en' }; },
    async describe() { return { createable: true, recordTypeInfos: [{ name: 'Master', recordTypeId: 'master', defaultRecordTypeMapping: true }], fields: [
      { name: 'Name', label: 'Name', type: 'string', createable: true },
      { name: 'D_Project__c', label: 'Project', type: 'reference', referenceTo: ['D_Project__c'], createable: true }
    ] }; },
    async picklist() { throw new Error('unexpected picklist'); }
  };
  /** Reviews alternative English descriptions against the same baseline and parent bindings. */
  const prepare = (source: string) => prepareTest('test', parseEnglish(source, 'test').scenario, reader, directory);
  const named = 'Create a Project named "First".\nCreate a Project named "Second".\nCreate a Requirement named "Copy" for Project "Second".';
  try {
    await prepare('Create a Project named "First". Call it First.\nCreate a Project named "Second". Call it Second.\nCreate a Requirement named "Copy" for Second. Call it Copy.');
    assert.equal(await prepare(named), 'unchanged');
    await assert.rejects(prepare(named.replace('for Project "Second"', 'for Project "First"')), /review required/);
    assert.equal(await prepare(named), 'unchanged');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('fresh discovery governs first publication, unchanged reuse, rename, and refusal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prepare-'));
  const path = join(directory, 'project.json');
  let label = 'Name';
  let calls = 0;
  const reader: MetadataReader = {
    async identity() { return { org: 'test', principal: 'tester', locale: 'en' }; },
    async describe() {
      calls++;
      if (!label) throw new Error('access revoked');
      return { createable: true, recordTypeInfos: [{ name: 'Master', recordTypeId: 'unused-api-id', defaultRecordTypeMapping: true }], fields: [{ name: 'Name', label, type: 'string', createable: true }] };
    },
    async picklist() { throw new Error('unexpected call'); }
  };
  const fields = { Name: 'Checkout' };
  const input = { schemaVersion: 1, name: 'Create project', steps: [{ action: 'create', as: 'project', object: 'Project__c', fields }] };
  /** Repeats preparation for one ID as the test varies metadata and scenario values. */
  const run = () => prepareTest('project', input, reader, directory);
  try {
    await assert.rejects(prepareForRun('project', input, reader, directory, true), /Review this scenario/);
    assert.deepEqual(await readdir(directory), []);
    assert.equal(await run(), 'created');
    const original = await stat(path);
    assert.equal((await prepareForRun('project', input, reader, directory, true)).status, 'unchanged');
    assert.equal((await stat(path)).mtimeMs, original.mtimeMs);
    label = 'Project Title';
    assert.equal(await run(), 'refreshed');
    const approved = await readFile(path, 'utf8');
    assert.match(approved, /Project Title/);
    assert.doesNotMatch(approved, /unused-api-id/);
    fields.Name = 'Another project';
    await assert.rejects(run(), /review required/);
    label = '';
    await assert.rejects(run(), /access revoked/);
    assert.equal(await readFile(path, 'utf8'), approved);
    assert.equal(calls, 6);
    assert.deepEqual(await readdir(directory), ['project.json']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});