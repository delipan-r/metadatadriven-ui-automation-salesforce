/** Translates controlled English into create steps and maps reviews and diagnostics back to author-facing terms. */
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { scenarioSchema } from './preflight.ts';

type Scenario = ReturnType<typeof scenarioSchema.parse>;
const objects = new Map([['account', 'Account'], ['project', 'D_Project__c'], ['requirement', 'D_Requirement__c'], ['defect', 'D_Defect__c']]);
const parents = new Map([['requirement', 'project'], ['defect', 'requirement']]);
/** Formats a vocabulary noun for instructions and diagnostics. */
const displayName = (kind: string) => kind[0].toUpperCase() + kind.slice(1);
const supportedNames = [...objects.keys()].map(displayName).join(', ');

/** Tests for one insertion, deletion or substitution when suggesting a noun, never for accepting it. */
function oneEditApart(left: string, right: string): boolean {
  if (Math.abs(left.length - right.length) > 1) return false;
  let index = 0;
  while (index < Math.min(left.length, right.length) && left[index] === right[index]) index++;
  if (left.length === right.length) return index < left.length && left.slice(index + 1) === right.slice(index + 1);
  return left.length > right.length ? left.slice(index + 1) === right.slice(index) : left.slice(index) === right.slice(index + 1);
}

/** Parses scenario text into ordered steps and their one-based Create line numbers. An optional Test title overrides defaultName. */
export function parseEnglish(source: string, defaultName: string) {
  const scenario: Scenario = { schemaVersion: 1, name: defaultName, steps: [] };
  const lines: number[] = [];
  const aliases = new Map<string, { alias: string; kind: string; name: string }>();
  let titled = false;
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    /** Reports a grammar or reference error at the current authored line. */
    const fail = (message: string): never => { throw new Error(`Line ${index + 1}: ${message}`); };
    const title = /^Test:\s*(.+)$/i.exec(line);
    if (title) {
      if (titled || lines.length) fail('Put one Test: title before the records.');
      scenario.name = title[1];
      titled = true;
      continue;
    }
    const description = /^Set its description to "([^"]+)"\.?$/i.exec(line);
    if (description) {
      const previous = scenario.steps.at(-1);
      if (!previous || previous.object !== objects.get('defect') || 'Description__c' in previous.fields) throw new Error(`Line ${index + 1}: set the description once, immediately after creating a Defect.`);
      previous.fields.Description__c = description[1];
      continue;
    }
    const create = /^Create an? (?:(completed|critical) )?(\S+) named "([^"]+)"(?: for (?:(\w+) "([^"]+)"|([\w ]+?)))?(?: with (status|severity) "([^"]+)")?(?:\. Call it ([A-Za-z][A-Za-z0-9_]*))?\.?$/id.exec(line);
    if (!create) throw new Error(`Line ${index + 1}: expected Create a Project named "...", optionally followed by a parent such as for Project "..." or a field value.`);
    const [, adjective, noun, name, parentType, parentName, reference, field, value, explicitAlias] = create;
    const kind = noun.toLowerCase();
    if (!objects.has(kind)) {
      const column = raw.indexOf(line) + create.indices![2][0] + 1;
      const matches = [...objects.keys()].filter(candidate => oneEditApart(kind, candidate));
      const hint = matches.length === 1 ? ` Did you mean "${displayName(matches[0])}"?` : '';
      throw new Error(`Line ${index + 1}, column ${column}: Unknown object name ${JSON.stringify(noun)}. English Create instructions support: ${supportedNames}.${hint}`);
    }
    const alias = explicitAlias ?? `record${lines.length + 1}`;
    if (aliases.has(alias.toLowerCase())) fail(`The alias ${alias} is already used.`);
    const fields: Scenario['steps'][number]['fields'] = { Name: name };
    const parent = parents.get(kind);
    if (parentType) {
      if (!parent || parentType.toLowerCase() !== parent) fail(parent ? `A ${noun} requires an earlier ${displayName(parent)}, not ${parentType}.` : `A ${noun} does not support a parent.`);
      const matches = [...aliases.values()].filter(candidate => candidate.kind === parent && candidate.name === parentName);
      if (!matches.length) fail(`No earlier ${parentType} named "${parentName}". Use the exact name from an earlier Create instruction.`);
      if (matches.length > 1) fail(`More than one earlier ${parentType} is named "${parentName}". Give them distinct names and specify the intended parent.`);
      fields[objects.get(parent!)!] = { ref: matches[0].alias };
    } else if (reference || parent) {
      const target = aliases.get((reference ?? '').toLowerCase());
      if (!parent || !target || target.kind !== parent) {
        const choices = [...aliases.values()].filter(candidate => candidate.kind === parent).map(candidate => reference ? candidate.alias : `${displayName(candidate.kind)} "${candidate.name}"`);
        fail(parent ? `Name an earlier ${parent} after "for". Choices: ${choices.join(', ') || 'none yet'}.` : `A ${noun} does not support a parent in this format.`);
      }
      fields[objects.get(parent!)!] = { ref: target!.alias };
    }
    if (adjective || field) {
      const key = field?.toLowerCase() ?? (adjective?.toLowerCase() === 'completed' ? 'status' : 'severity');
      if ((adjective && field) || (key === 'status' ? kind !== 'project' : kind !== 'defect')) fail(`Unsupported or duplicate ${key} for ${noun}.`);
      fields[key === 'status' ? 'Status__c' : 'Severity__c'] = value ?? (key === 'status' ? 'Completed' : 'Critical');
    }
    scenario.steps.push({ action: 'create', object: objects.get(kind)!, as: alias, fields });
    aliases.set(alias.toLowerCase(), { alias, kind, name });
    lines.push(index + 1);
  }
  if (!lines.length) throw new Error('Expected at least one Create instruction.');
  return { scenario: scenarioSchema.parse(scenario), lines };
}

/** Reads a UTF-8 .txt scenario, using its basename as the default title and its path in parse errors. */
export async function readScenario(path: string) {
  const extension = extname(path);
  if (extension.toLowerCase() !== '.txt') throw new Error('Use a .txt English scenario.');
  const source = await readFile(path, 'utf8');
  try {
    return parseEnglish(source, basename(path, extension));
  } catch (error) {
    if (error instanceof Error) throw new Error(`${path}: ${error.message}`, { cause: error });
    throw error;
  }
}

/** Prefixes a step diagnostic with its original Create line when the parser supplied a mapping. */
export function withSourceLine(error: unknown, lines: number[]) {
  const message = error instanceof Error ? error.message : 'Validation failed';
  const step = /^Step (\d+)\b/.exec(message);
  const line = step && lines[Number(step[1]) - 1];
  return line ? `Line ${line}: ${message}` : message;
}

/** Renders steps as numbered instructions using the caller's field labels and the referenced parents' names. */
export function formatReview(steps: Scenario['steps'], label: (index: number, field: string) => string) {
  const records = new Map(steps.map(step => [step.as, step]));
  const names = new Map([...objects].map(([name, object]) => [object, name]));
  return steps.map((step, index) => {
    const fields = Object.entries(step.fields).filter(([key]) => key !== 'Name').map(([key, value]) => {
      if (typeof value === 'string') return `${label(index, key)}: ${JSON.stringify(value)}`;
      const parent = records.get(value.ref)!;
      return `belongs to the ${names.get(parent.object) ?? parent.object} ${JSON.stringify(parent.fields.Name)}`;
    });
    return `${index + 1}. Create ${names.get(step.object) ?? step.object} ${JSON.stringify(step.fields.Name)}${fields.length ? '; ' + fields.join('; ') : ''}`;
  }).join('\n');
}