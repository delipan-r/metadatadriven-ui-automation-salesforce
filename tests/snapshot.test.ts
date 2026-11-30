/** Checks the detailed snapshot schema rejects unsupported versions and unexpected field properties. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotSchema } from '../src/metadata/snapshot.ts';

test('requires a supported schema version and rejects unrecognized field properties', () => {
  const snapshot = { schemaVersion: 1, context: { org: 'fixture', principal: 'tester', locale: 'en-US' }, objects: {} };
  assert.ok(snapshotSchema.safeParse(snapshot).success);
  assert.equal(snapshotSchema.safeParse({ ...snapshot, schemaVersion: 2 }).success, false);
  const objects = { Account: { recordType: 'Master', createFields: { Name: { type: 'text', label: 'Account Name', xpath: '/input' } } } };
  assert.equal(snapshotSchema.safeParse({ ...snapshot, objects }).success, false);
});