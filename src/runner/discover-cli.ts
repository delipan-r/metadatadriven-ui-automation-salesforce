/**
 * Live review entry point for `review` and `discover`. Reads the English scenario
 * against current Salesforce metadata. With --test-id it also prepares or compares
 * a local baseline; neither mode opens a browser or changes Salesforce records.
 */
import { prepareForRun } from './prepare.ts';
import { parseArgs } from 'node:util';
import { discoverScenario } from '../metadata/discover.ts';
import { salesforceReader } from '../metadata/salesforce.ts';
import { formatReview, readScenario, withSourceLine } from './scenario-input.ts';

let lines: number[] = [];
try {
  const { values } = parseArgs({ options: { org: { type: 'string' }, scenario: { type: 'string' }, 'test-id': { type: 'string' } } });
  if (!values.org || !values.scenario) throw new Error('Supply --org <alias> --scenario <file.txt> [--test-id <id>]');
  const planPurpose = values['test-id'] === undefined ? 'No local plan will be written.' : `If validation passes, prepare or compare local plan ${values['test-id']}.`;
  console.info(`[INFO] Live review: parse ${values.scenario} and check its objects, fields, picklist values, and parent references against current Salesforce metadata in ${values.org}. ${planPurpose} No browser opens and no Salesforce records are changed.`);
  const input = await readScenario(values.scenario);
  lines = input.lines;
  const reader = await salesforceReader(values.org);
  if (values['test-id'] !== undefined) {
    const { status, plan } = await prepareForRun(values['test-id'], input.scenario, reader, 'test-plans');
    console.log(formatReview(plan.intent.steps, (index, field) => plan.locators[plan.intent.steps[index].object][field].label));
    console.log(`Test plan ${status}: test-plans/${values['test-id']}.json. No browser launched or records changed.`);
  } else {
    const { snapshot, scenario } = await discoverScenario(input.scenario, reader);
    console.log(formatReview(scenario.steps, (index, field) => snapshot.objects[scenario.steps[index].object].createFields[field].label));
    console.log(`Discovered ${Object.keys(snapshot.objects).join(', ')}. Validated ${scenario.steps.length} steps. No browser launched or records changed.`);
  }
} catch (error) {
  console.error(`[ERROR] ${withSourceLine(error, lines)}`);
  process.exitCode = 1;
}