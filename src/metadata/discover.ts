/** Collects just the live metadata required by a scenario for review and plan preparation. */
import { scenarioSchema, validateScenario } from '../runner/preflight.ts';
import { snapshotSchema, type Snapshot } from './snapshot.ts';

type Description = {
  createable: boolean;
  recordTypeInfos: { defaultRecordTypeMapping: boolean; recordTypeId: string; name: string }[];
  fields: { name: string; type: string; label: string; createable: boolean; referenceTo?: string[] | null }[];
};

/** Read-only metadata boundary implemented by the Salesforce adapter and supplied by fixtures in tests. */
export interface MetadataReader {
  /** Returns the authenticated org, user and locale that scope these metadata reads. */
  identity(): Promise<Snapshot['context']>;
  /** Reads object create access, field descriptions and record type mappings by API name. */
  describe(object: string): Promise<Description>;
  /** Reads allowed field values for a specific object and record type ID. */
  picklist(object: string, recordTypeId: string, field: string): Promise<string[]>;
}

/** Returns a validated scenario and in-memory snapshot. Describes each used object once per call and rejects unsupported fields. */
export async function discoverScenario(input: unknown, reader: MetadataReader) {
  const scenario = scenarioSchema.parse(input);
  const context = await reader.identity();
  const objects: Snapshot['objects'] = Object.create(null);
  for (const object of new Set(scenario.steps.map(step => step.object))) {
    const description = await reader.describe(object);
    const recordType = description.recordTypeInfos.find(info => info.defaultRecordTypeMapping);
    const firstStep = scenario.steps.findIndex(step => step.object === object) + 1;
    if (!description.createable || !recordType) throw new Error(`Step ${firstStep}: ${object} is not creatable or has no default record type`);
    const createFields: Snapshot['objects'][string]['createFields'] = Object.create(null);
    objects[object] = { recordType: recordType.name, createFields };
    for (const [index, step] of scenario.steps.entries()) {
      if (step.object !== object) continue;
      for (const name of Object.keys(step.fields)) {
        if (Object.hasOwn(createFields, name)) continue;
        const field = description.fields.find(candidate => candidate.name === name);
        const location = `Step ${index + 1}: ${object}.${name}`;
        if (!field?.createable) throw new Error(`${location} is missing or not creatable`);
        const label = field.label;
        if (field.type === 'string' || field.type === 'textarea') createFields[name] = { type: 'text', label };
        else if (field.type === 'reference') createFields[name] = { type: 'lookup', label, targets: field.referenceTo ?? [] };
        else if (field.type === 'picklist') createFields[name] = { type: 'picklist', label, values: await reader.picklist(object, recordType.recordTypeId, name) };
        else throw new Error(`${location}: unsupported Salesforce field type ${field.type}`);
      }
    }
  }
  const snapshot = snapshotSchema.parse({ schemaVersion: 1, context, objects });
  validateScenario(snapshot, scenario);
  return { snapshot, scenario };
}