/** Defines internal create instructions and validates them against detailed metadata without I/O. */
import { z } from 'zod';
import { apiName, type Snapshot } from '../metadata/snapshot.ts';

/** Structural contract for parsed scenarios; metadata-dependent rules are checked by validateScenario. */
export const scenarioSchema = z.strictObject({
  schemaVersion: z.literal(1), name: z.string().min(1),
  steps: z.array(z.strictObject({
    action: z.literal('create'), object: apiName, as: apiName,
    fields: z.record(apiName, z.union([z.string(), z.strictObject({ ref: apiName })]))
  })).min(1)
});

/** Returns the parsed scenario or throws on invalid fields, picklist choices or references to earlier steps. */
export function validateScenario(snapshot: Snapshot, input: unknown) {
  const scenario = scenarioSchema.parse(input);
  const aliases = new Map<string, string>();
  for (const [index, step] of scenario.steps.entries()) {
    const location = `Step ${index + 1} (${step.object} as ${step.as})`;
    if (aliases.has(step.as)) throw new Error(`${location}: duplicate alias`);
    if (!Object.hasOwn(snapshot.objects, step.object)) throw new Error(`${location}: unknown object`);
    const fields = snapshot.objects[step.object].createFields;
    for (const [name, value] of Object.entries(step.fields)) {
      if (!Object.hasOwn(fields, name)) throw new Error(`${location}: ${name} not in create metadata`);
      const field = fields[name];
      if (field.type === 'lookup') {
        const target = typeof value === 'object' ? aliases.get(value.ref) : undefined;
        if (!target || !field.targets.includes(target)) throw new Error(`${location}: ${name} requires a preceding alias for ${field.targets.join(' or ')}`);
      } else if (field.type === 'picklist' && (typeof value !== 'string' || !field.values.includes(value))) {
        const choices = field.values.map(choice => JSON.stringify(choice)).join(', ');
        throw new Error(`${location}: invalid picklist value for ${name}: ${JSON.stringify(value)}. Choose one of: ${choices}.`);
      } else if (typeof value !== 'string') {
        throw new Error(`${location}: invalid ${field.type} value for ${name}`);
      }
    }
    aliases.set(step.as, step.object);
  }
  return scenario;
}