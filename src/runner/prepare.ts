/** Builds and compares the per-test baseline shared by live review and browser execution. */
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { discoverScenario, type MetadataReader } from '../metadata/discover.ts';

/** Prepares the plan and returns only its publication status: created, refreshed or unchanged. */
export async function prepareTest(id: string, input: unknown, reader: MetadataReader, directory: string) {
  return (await prepareForRun(id, input, reader, directory)).status;
}

/**
 * Runs fresh discovery under a per-ID lock and returns the validated plan and publication status.
 * Compatible label or format changes are written atomically; intent, type or target changes
 * throw without replacing the baseline. Set requireReviewed to reject a missing baseline before Save.
 */
export async function prepareForRun(id: string, input: unknown, reader: MetadataReader, directory: string, requireReviewed = false) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id)) throw new Error('Invalid test ID');
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${id}.json`);
  const lock = await open(`${path}.lock`, 'wx');
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const discovery = await discoverScenario(input, reader);
    const previous = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    const old = previous === undefined ? undefined : JSON.parse(previous);
    const plan = buildPlan(id, discovery, old?.intent?.steps);
    const encoded = JSON.stringify(plan, null, 2) + '\n';
    if (requireReviewed && previous === undefined) throw new Error('Review this scenario with the same test ID before saving.');
    if (previous === encoded) return { status: 'unchanged', plan } as const;
    if (previous !== undefined && !matchesBaseline(old, plan)) {
      throw new Error('Test intent, field type or target changed: review required; existing plan retained');
    }
    await writeFile(temp, encoded, { flag: 'wx', mode: 0o600 });
    await rename(temp, path);
    return { status: previous === undefined ? 'created' : 'refreshed', plan } as const;
  } finally {
    await rm(temp, { force: true });
    await lock.close();
    await rm(`${path}.lock`);
  }
}

/** Fresh execution input, including ordered steps, approved record types and object-scoped locator hints. */
export type PreparedPlan = ReturnType<typeof buildPlan>;

/** Builds the canonical v3 plan without I/O, retaining reviewed aliases for positional steps. */
function buildPlan(id: string, { scenario, snapshot }: Awaited<ReturnType<typeof discoverScenario>>, previousSteps?: { as?: unknown }[]) {
  const stepIds = new Map(scenario.steps.map((step, index) => {
    const storedId = previousSteps?.[index]?.as;
    return [step.as, step.as === `record${index + 1}` && typeof storedId === 'string' ? storedId : step.as];
  }));
  if (new Set(stepIds.values()).size !== stepIds.size) throw new Error('Test intent changed: review required; existing plan retained');
  const steps = scenario.steps.map(step => ({ ...step, as: stepIds.get(step.as)!, fields: Object.fromEntries(
    Object.entries(step.fields).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) =>
      [key, typeof value === 'string' ? value : { ref: stepIds.get(value.ref)! }])
  ) as typeof step.fields }));
  const typesByObject = Object.fromEntries(Object.entries(snapshot.objects).map(([object, metadata]) => [object, metadata.recordType] as const));
  const types = Object.values(typesByObject);
  const intent = { context: snapshot.context, steps, recordType: new Set(types).size === 1 ? types[0] : typesByObject };
  const locators = Object.fromEntries(Object.entries(snapshot.objects).map(([object, metadata]) => [object,
    Object.fromEntries(Object.entries(metadata.createFields).map(([name, field]) => [name, { kind: field.type, label: field.label }] as const))
  ] as const));
  return { version: 3, id, intent, locators };
}

/** Narrows an untrusted JSON object before inspecting a saved baseline. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Checks the complete approved field set and kinds; labels may change. */
function matchesFields(row: unknown, hints: PreparedPlan['locators'][string], fields: string[]) {
  if (!isObject(row) || Object.keys(row).length !== fields.length) return false;
  return fields.every(field => {
    const stored = row[field];
    return Object.hasOwn(row, field) && isObject(stored) && stored.kind === hints[field].kind;
  });
}

/** Compares fresh intent in the baseline's original format so migration never grants new approval. */
function matchesBaseline(old: unknown, plan: PreparedPlan) {
  if (!isObject(old) || old.id !== plan.id) return false;
  const { intent, locators } = plan;
  const rows = old.locators;
  switch (old.version) {
    case 1:
      if (!Array.isArray(rows) || rows.length !== intent.steps.length) return false;
      if (!intent.steps.every((step, index) => matchesFields(rows[index], locators[step.object], Object.keys(step.fields)))) return false;
      break;
    case 2:
    case 3:
      if (!isObject(rows) || Object.keys(rows).length !== Object.keys(locators).length) return false;
      if (!Object.entries(locators).every(([object, hints]) => matchesFields(rows[object], hints, Object.keys(hints)))) return false;
      break;
    default:
      return false;
  }
  const { context, steps, recordType } = intent;
  const expected = old.version === 3 ? intent : { context, steps, recordTypes: steps.map(step =>
    typeof recordType === 'string' ? recordType : recordType[step.object]) };
  return JSON.stringify(old.intent) === JSON.stringify(expected);
}