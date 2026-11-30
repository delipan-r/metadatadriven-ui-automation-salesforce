/** Checks scenario fields, picklist choices and backward lookup references against offline metadata. */
import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from '../metadata/example.json' with { type: 'json' };
import { snapshotSchema } from '../src/metadata/snapshot.ts';
import { validateScenario } from '../src/runner/preflight.ts';

const snapshot = snapshotSchema.parse(fixture);
const example = { schemaVersion: 1, name: 'Validation fixture', steps: [
  { action: 'create', object: 'Account', as: 'account', fields: { Name: 'Account' } },
  { action: 'create', object: 'D_Project__c', as: 'project', fields: { Name: 'Project' } },
  { action: 'create', object: 'D_Requirement__c', as: 'requirement', fields: { Name: 'Requirement', Project__c: { ref: 'project' } } },
  { action: 'create', object: 'D_Defect__c', as: 'defect', fields: { Name: 'Defect', Requirement__c: { ref: 'requirement' }, Severity__c: 'Critical' } }
] };
test('accepts mixed standard/custom steps with typed prior references', () => {
  assert.equal(validateScenario(snapshot, example).steps.length, 4);
});
for (const [name, fields, reason] of [
  ['missing field', { Status__c: 'Active' }, /Step 4.*Status__c/],
  ['unlisted picklist value', { Severity__c: 'Urgent' }, /Step 4.*Severity__c: "Urgent"\. Choose one of: "Critical", "Normal"\./],
  ['wrong lookup target', { Requirement__c: { ref: 'account' } }, /Step 4.*Requirement__c/],
  ['forward reference', { Requirement__c: { ref: 'future' } }, /Step 4.*Requirement__c/]
] as const) {
  test(`rejects ${name} before execution`, () => {
    const steps = [...example.steps.slice(0, 3), { ...example.steps[3], fields }];
    assert.throws(() => validateScenario(snapshot, { ...example, steps }), reason);
  });
}