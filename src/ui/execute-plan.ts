/** Executes reviewed create steps in Lightning and checks persisted values independently of the form. */
import type { Locator, Page, Response } from 'playwright';
import type { PreparedPlan } from '../runner/prepare.ts';

type RecordValues = Record<string, string>;
type Step = PreparedPlan['intent']['steps'][number];
type FieldHints = PreparedPlan['locators'][string];
type Binding = { id: string; name: string };
type Progress = { stage: string };
/** API reads supplied by the runner so UI state alone cannot establish a successful Save. */
interface RecordChecks {
  /** Checks for an existing record name before attempting creation. */
  exists(object: string, name: string): Promise<boolean>;
  /** Retrieves the specified fields from a record identified by object and ID. */
  read(object: string, id: string, fields: string[]): Promise<Record<string, unknown>>;
}

/**
 * Fills the first form and cancels in preview mode; otherwise saves each step once and
 * verifies supplied fields and parent IDs via the API. A confirmed prefix is checked before
 * resuming. Returns alias-to-record bindings; an uncertain Save stops the run without a retry.
 */
export async function executePlan(page: Page, origin: string, plan: PreparedPlan, checks: RecordChecks,
  onVerified: (alias: string, id: string) => void = () => {}, preview = false, confirmedPrefix: string[] = []) {
  const records = await checkRecords(plan, checks, preview, confirmedPrefix);
  for (const [index, step] of plan.intent.steps.entries()) {
    if (index < confirmedPrefix.length) continue;
    const progress = { stage: 'open form' };
    let attempted = false;
    try {
      const form = await openForm(page, origin, step, records);
      const hints = plan.locators[step.object];
      const expected = await fillFields(page, origin, form, step, hints, records, progress);
      if (preview) {
        progress.stage = 'cancel preview';
        await form.getByRole('button', { name: 'Cancel', exact: true }).click();
        await form.waitFor({ state: 'hidden' });
        break;
      }
      progress.stage = 'save and verify stored fields';
      if (new URL(page.url()).origin !== origin) throw new Error();
      attempted = true;
      const id = await saveOnce(page, form, origin, step.object, expected.Name, progress);
      /*Read the record independently and verify that the stored fields match the expected values.*/
      await verifyStoredFields(checks, step.object, id, hints, expected, progress);
      records.set(step.as, { id, name: expected.Name });
      onVerified(step.as, id);
    } catch {
      const outcome = attempted ? 'Save may have committed; reconcile in Salesforce before retrying.' : 'No Save attempted for this step.';
      throw new Error(`Step ${index + 1} (${step.as}): failed to ${progress.stage}. ${outcome}`);
    }
  }
  return records;
}

/** Checks all names and previously confirmed records before allowing any form interaction. */
async function checkRecords(plan: PreparedPlan, checks: RecordChecks, preview: boolean, confirmedPrefix: string[]) {
  const records = new Map<string, Binding>();
  const names = new Set<string>();
  if (confirmedPrefix.length && (preview || confirmedPrefix.length >= plan.intent.steps.length || new Set(confirmedPrefix).size !== confirmedPrefix.length || confirmedPrefix.some(id => !/^[A-Za-z0-9]{18}$/.test(id)))) throw new Error('Invalid confirmed record prefix');
  for (const [index, step] of plan.intent.steps.entries()) {
    const name = step.fields.Name;
    const recordType = typeof plan.intent.recordType === 'string' ? plan.intent.recordType : plan.intent.recordType[step.object];
    if (recordType !== 'Master' || typeof name !== 'string' || !name.trim()) {
      throw new Error(`Step ${index + 1}: runner requires Master record type and an explicit Name`);
    }
    const key = JSON.stringify([step.object, name.trim().toLowerCase()]);
    if (names.has(key)) throw new Error(`Step ${index + 1}: repeated name; no Save attempted`);
    names.add(key);
    const id = confirmedPrefix[index];
    if (id) {
      const stored = await checks.read(step.object, id, [...new Set(['CreatedById', ...Object.keys(step.fields)])]);
      if (stored.CreatedById !== plan.intent.context.principal || !Object.entries(step.fields).every(([field, value]) => stored[field] === (typeof value === 'string' ? value : records.get(value.ref)?.id))) throw new Error(`Step ${index + 1}: confirmed record does not match creator or plan; no Save attempted`);
      records.set(step.as, { id, name });
    } else if (await checks.exists(step.object, name)) throw new Error(`Step ${index + 1}: record name already exists or repeats; no Save attempted`);
  }
  return records;
}

/** Opens the create dialog with lookup defaults bound to verified parent IDs. */
async function openForm(page: Page, origin: string, step: Step, records: Map<string, Binding>) {
  const entry = new URL(`/lightning/o/${step.object}/new`, origin);
  const defaults = Object.entries(step.fields).flatMap(([field, value]) => {
    if (typeof value === 'string') return [];
    const parent = records.get(value.ref);
    if (!parent) throw new Error();
    return [`${field}=${parent.id}`];
  });
  if (defaults.length) entry.searchParams.set('defaultFieldValues', defaults.join(','));
  await page.goto(entry.href, { waitUntil: 'domcontentloaded' });
  const form = page.getByRole('dialog');
  await form.waitFor();
  await form.getByRole('button', { name: 'Save', exact: true }).waitFor();
  return form;
}

/** Fills only this step's fields and returns the values that the independent API read must match. */
async function fillFields(page: Page, origin: string, form: Locator, step: Step, hints: FieldHints, records: Map<string, Binding>, progress: Progress) {
  const expected: RecordValues = Object.create(null);
  for (const [field, value] of Object.entries(step.fields)) {
    progress.stage = `fill ${field}`;
    if (new URL(page.url()).origin !== origin) throw new Error();
    const { kind, label } = hints[field];
    if (kind === 'text' && typeof value === 'string') {
      await form.getByRole('textbox', { name: label, exact: true }).fill(value);
      expected[field] = value;
    } else if (kind === 'picklist' && typeof value === 'string') {
      await selectPicklist(form, label, field, value, progress);
      expected[field] = value;
    } else if (kind === 'lookup' && typeof value === 'object') {
      const parent = records.get(value.ref);
      if (!parent) throw new Error();
      await selectParent(form, label, parent);
      expected[field] = parent.id;
    } else throw new Error();
  }
  return expected;
}

/** Selects a planned API value from either a native select or a Lightning picklist. */
async function selectPicklist(form: Locator, label: string, field: string, value: string, progress: Progress) {
  const control = form.getByRole('combobox', { name: label, exact: true });
  if (await control.evaluate(element => element.tagName === 'SELECT')) {
    await control.selectOption({ value });
    return;
  }
  progress.stage = `open ${field} picklist`;
  await control.click();
  progress.stage = `select ${field} option`;
  const option = form.getByRole('option', { name: value, exact: true });
  if (await option.getAttribute('data-value') !== value) throw new Error();
  await option.click();
}

/** Keeps an existing default selection or picks the option carrying the verified parent's ID. */
async function selectParent(form: Locator, label: string, parent: Binding) {
  const control = form.getByRole('combobox', { name: label, exact: true });
  await control.waitFor();
  const clear = form.getByRole('button', { name: `Clear ${label} Selection`, exact: true });
  const selected = await clear.waitFor({ timeout: 5000 }).then(() => true, () => false);
  if (selected && await control.inputValue() === parent.name) return;
  await control.fill(parent.name);
  const ids = [parent.id, parent.id.slice(0, 15)];
  const selector = ids.flatMap(id => [`[data-value="${id}"]`, `[data-record-id="${id}"]`]).join(',');
  await form.getByRole('option').and(form.locator(selector)).click();
}

/** Registers both acknowledgement listeners before clicking Save exactly once. */
async function saveOnce(page: Page, form: Locator, origin: string, object: string, name: string, progress: Progress) {
  const recordPath = new RegExp(`^/lightning/r/(?:${object}/)?([A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?)/view/?$`);
  let responseId: string | undefined;
  const acknowledgement = Promise.any([
    page.waitForURL(url => url.origin === origin && recordPath.test(url.pathname), { timeout: 30000 }).then(() => recordPath.exec(new URL(page.url()).pathname)![1]),
    page.waitForResponse(async response => {
      const candidate = await createdId(response, origin, object, name).catch(() => undefined);
      if (typeof candidate !== 'string' || !/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(candidate)) return false;
      responseId = candidate;
      return true;
    }, { timeout: 30000 }).then(() => responseId!)
  ]);
  try {
    const [, id] = await Promise.all([form.getByRole('button', { name: 'Save', exact: true }).click(), acknowledgement]);
    return id;
  } catch (error) {
    if (await form.isVisible()) {
      const invalid = await form.locator('[aria-invalid="true"]').evaluateAll(elements => elements.map(element => (element as HTMLInputElement).labels?.[0]?.textContent?.trim() || element.getAttribute('aria-label') || element.tagName));
      progress.stage = `confirm Save (form still open; invalid controls: ${invalid.join(', ') || 'none marked'})`;
    }
    throw error;
  }
}

/** Reads by record ID; only lookup comparisons permit equivalent 15- and 18-character IDs. */
async function verifyStoredFields(checks: RecordChecks, object: string, id: string, hints: FieldHints, expected: RecordValues, progress: Progress) {
  const stored = await checks.read(object, id, Object.keys(expected));
  for (const [field, value] of Object.entries(expected)) {
    progress.stage = `verify ${field}`;
    const actual = stored[field];
    if (hints[field].kind === 'lookup') {
      if (typeof actual !== 'string' || !/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(actual)) throw new Error();
      if (actual.length === value.length ? actual !== value : actual.slice(0, 15) !== value.slice(0, 15)) throw new Error();
    } else if (actual !== value) throw new Error();
  }
}

/** Extracts a matching create acknowledgement from a Lightning response, or returns undefined if no ID can be established. */
async function createdId(response: Response, origin: string, object: string, name: string): Promise<string | undefined> {
  const url = new URL(response.url());
  if (url.origin !== origin || response.request().method() !== 'POST' || !response.ok()) return;
  if (/\/ui-api\/records\/?$/.test(url.pathname)) {
    const input = response.request().postDataJSON();
    if (input?.apiName !== object || input.fields?.Name !== name) return;
    const record = await response.json();
    if (record.apiName === object) return record.id;
  } else if (url.pathname.endsWith('/aura')) {
    const message = new URLSearchParams(response.request().postData() ?? '').get('message');
    if (!message) return;
    const action = JSON.parse(message).actions?.find((candidate: { descriptor: string; params?: { recordInput?: { apiName: string; fields: { Name?: string } } } }) =>
      candidate.descriptor.endsWith('/ACTION$createRecord') && candidate.params?.recordInput?.apiName === object && candidate.params.recordInput.fields.Name === name);
    if (!action) return;
    const result = (await response.json()).actions?.find((candidate: { id: string; state: string }) => candidate.id === action.id && candidate.state === 'SUCCESS');
    return result?.returnValue?.id;
  }
}