/** Checks authored English steps, parent selection and source locations in parser and validation errors. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnglish, readScenario, withSourceLine } from '../src/runner/scenario-input.ts';
import { validateScenario } from '../src/runner/preflight.ts';
import { snapshotSchema } from '../src/metadata/snapshot.ts';
import metadata from './fixtures/delivery.json' with { type: 'json' };

test('English cutover preserves all reviewed values and exact parent references', async () => {
  const input = await readScenario('scenarios/headed/cutover-english.txt');
  assert.equal(input.scenario.name, 'Natural-language cutover: verify both project streams');
  assert.deepEqual(input.scenario.steps.map(step => [step.action, step.object, step.as, step.fields]), [
    ['create', 'D_Project__c', 'record1', { Name: 'NPL1123-Cutover Legacy', Status__c: 'Completed' }],
    ['create', 'D_Project__c', 'record2', { Name: 'NPL1123-Cutover Replacement', Status__c: 'In Progress' }],
    ['create', 'D_Requirement__c', 'record3', { Name: 'NPL1123-Cutover Import', D_Project__c: { ref: 'record2' } }],
    ['create', 'D_Requirement__c', 'record4', { Name: 'NPL1123-Cutover Archive', D_Project__c: { ref: 'record1' } }],
    ['create', 'D_Defect__c', 'record5', { Name: 'NPL1123-Cutover Missing rows', D_Requirement__c: { ref: 'record3' }, Severity__c: 'Critical', Description__c: 'The import completes without copying all source rows; reconciliation totals differ.' }]
  ]);
});

test('JSON is not an authored scenario format', async () => {
  await assert.rejects(readScenario('metadata/dev-ui.json'), /Use a .txt English scenario/);
});

test('ambiguous or forward references and unrecognized instructions stop at their line', () => {
  const projects = 'Create a Project named "Old". Call it Legacy.\nCreate a Project named "New". Call it Replacement.';
  assert.throws(() => parseEnglish(`${projects}\nCreate a Requirement named "Import" for the project.`, 'test'), /Line 3:.*Choices: Legacy, Replacement/);
  assert.throws(() => parseEnglish('Create a Requirement named "Import" for Later.\n' + projects, 'test'), /Line 1:.*none yet/);
  assert.throws(() => parseEnglish(`${projects}\nSkip verification.`, 'test'), /Line 3:/);
});

test('invalid severity is rejected by metadata validation with its English line', () => {
  const input = parseEnglish('Test: Invalid severity\n\nCreate a Project named "One". Call it Parent.\nCreate a Requirement named "Two" for Parent. Call it Import.\nCreate a Defect named "Three" for Import with severity "Imaginary".', 'test');
  assert.throws(() => validateScenario(snapshotSchema.parse(metadata), input.scenario), error =>
    /^Line 5: Step 3 .*invalid picklist value for Severity__c/.test(withSourceLine(error, input.lines)));
});

test('object diagnostics locate the noun and suggest only a close supported name', () => {
  assert.throws(() => parseEnglish('Test: Typo\nCreate a completed Proxect named "Old".', 'test'),
    /Line 2, column 20: Unknown object name "Proxect"\. English Create instructions support: Account, Project, Requirement, Defect\. Did you mean "Project"\?/);
  assert.throws(() => parseEnglish('  Create an Invoice named "Old".', 'test'),
    /Line 1, column 13: Unknown object name "Invoice"\. English Create instructions support: Account, Project, Requirement, Defect\.$/);
  assert.throws(() => parseEnglish('Create a Project named Old.', 'test'), /Line 1: expected Create/);
  assert.equal(parseEnglish('Create a completed pRoJeCt named "Old".', 'test').scenario.steps[0].object, 'D_Project__c');
});

test('quoted parents must identify exactly one earlier record of the right type', () => {
  const project = 'Create a Project named "Migration".';
  const child = 'Create a Requirement named "Copy" for Project "Migration".';
  assert.throws(() => parseEnglish([child, project].join('\n'), 'test'), /Line 1: No earlier Project named "Migration"/);
  assert.throws(() => parseEnglish([project, project, child].join('\n'), 'test'), /Line 3: More than one earlier Project/);
  assert.throws(() => parseEnglish([project, child.replace('for Project', 'for Account')].join('\n'), 'test'), /Line 2:.*requires an earlier Project/);
});