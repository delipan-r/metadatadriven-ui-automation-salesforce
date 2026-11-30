/**
 * Offline `validate` command. Takes a metadata JSON file and an English scenario.
 * An inventory checks app membership; a detailed snapshot also checks field values
 * and lookup targets. Neither path contacts Salesforce or writes a plan.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inventorySchema, snapshotSchema } from '../metadata/snapshot.ts';
import { validateScenario } from './preflight.ts';
import { formatReview, readScenario, withSourceLine } from './scenario-input.ts';

let lines: number[] = [];
try {
  const [snapshotPath, scenarioPath, ...extra] = process.argv.slice(2);
  if (!snapshotPath || !scenarioPath || extra.length) throw new Error('Usage: npm run validate -- <snapshot.json> <scenario.txt>');
  console.info(`[INFO] Offline validation: check ${scenarioPath} against ${snapshotPath}. No Salesforce connection or test plan changes.`);
  const snapshotBytes = await readFile(snapshotPath);
  const metadata = JSON.parse(snapshotBytes.toString('utf8'));
  const input = await readScenario(scenarioPath);
  lines = input.lines;
  const digest = createHash('sha256').update(snapshotBytes).digest('hex');
  if (metadata?.schemaVersion === 2) {
    const objects = new Set(inventorySchema.parse(metadata).objects);
    for (const [index, step] of input.scenario.steps.entries()) {
      if (!objects.has(step.object)) throw new Error(`Step ${index + 1}: ${step.object} not in app inventory`);
    }
    console.log(formatReview(input.scenario.steps, (_index, field) => field.replace(/__c$/, '')));
    console.log(`Checked syntax and app membership for ${input.scenario.steps.length} steps; inventory sha256:${digest}. Live review checks fields, picklist values and lookup targets.`);
  } else {
    const snapshot = snapshotSchema.parse(metadata);
    const scenario = validateScenario(snapshot, input.scenario);
    console.log(formatReview(scenario.steps, (index, field) => snapshot.objects[scenario.steps[index].object].createFields[field].label));
    console.log(`Validated ${scenario.steps.length} steps for ${scenario.name}; snapshot sha256:${digest}. No browser launched.`);
  }
} catch (error) {
  console.error(`[ERROR] ${error instanceof SyntaxError ? 'Invalid metadata snapshot JSON' : withSourceLine(error, lines)}`);
  process.exitCode = 1;
}