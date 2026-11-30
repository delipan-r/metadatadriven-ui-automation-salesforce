/** Exercises the runner in Chromium against local forms, including parent verification and uncertain Save outcomes. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import metadata from './fixtures/delivery.json' with { type: 'json' };
import { parseEnglish } from '../src/runner/scenario-input.ts';
import { snapshotSchema } from '../src/metadata/snapshot.ts';
import { validateScenario } from '../src/runner/preflight.ts';
import { executePlan } from '../src/ui/execute-plan.ts';

test('browser entry point rejects unknown flags before reading the scenario or handoff', () => {
  const cli = fileURLToPath(new URL('../src/runner/run-plan.ts', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'unused.txt', 'test', '--unsupported'], { input: '', encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Run stopped: check arguments, CLI handoff and pinned org\/user/);
  assert.equal(result.stdout, '');
});

test('execute the delivery plan in Chromium; stop on conflicts and uncertain saves', async () => {
  const snapshot = snapshotSchema.parse(metadata);
  const { scenario } = parseEnglish(`Create an Account named "Example account".
Create a Project named "Project Alpha". Call it Project.
Create a Requirement named "Login" for Project. Call it Login.
Create a critical Defect named "Login timeout" for Login.`, 'Browser fixture');
  const { steps } = validateScenario(snapshot, scenario);
  const plan = { version: 3, id: 'delivery', intent: { context: snapshot.context, steps, recordType: 'Master' },
    locators: Object.fromEntries(Object.entries(snapshot.objects).map(([object, metadata]) => [object,
      Object.fromEntries(Object.entries(metadata.createFields).map(([key, field]) => [key, { kind: field.type, label: field.label }] as const))
    ] as const)) };
  const ids = steps.map((_, index) => String(index + 1).padStart(18, '1'));
  const origin = 'https://fixture.test';
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const writes: Record<string, string>[] = [];
    await page.exposeFunction('capture', (values: Record<string, string>) => { writes.push(values); });
    await page.route(`${origin}/**`, async route => {
      const object = new URL(route.request().url()).pathname.split('/')[3];
      const index = steps.findIndex(step => step.object === object);
      const controls = Object.entries(plan.locators[object]).map(([field, hint]) => {
        if (hint.kind === 'text') return `<input name="${field}" aria-label="${hint.label}">`;
        if (hint.kind === 'picklist') return `<button type="button" role="combobox" aria-label="${hint.label}"></button><button type="button" role="option" data-value="Critical" onclick="this.form.${field}.value=this.dataset.value">Critical</button><input type="hidden" name="${field}">`;
        return `<input role="combobox" aria-label="${hint.label}"><input type="hidden" name="${field}">` +
          [ids[0], ids[index - 1]].map(id => `<button type="button" role="option" data-value="${id}" onclick="this.form.${field}.value=this.dataset.value">Same name</button>`).join('');
      }).join('');
      const acknowledge = index === 0
        ? `await fetch('/ui-api/records', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({apiName:'${object}', fields})})`
        : index === 1
          ? `await fetch('/aura', {method:'POST', body:new URLSearchParams({message:JSON.stringify({actions:[{id:'create',descriptor:'fixture/ACTION$createRecord',params:{recordInput:{apiName:'${object}',fields}}}]})})})`
          : `history.pushState({},'', '/lightning/r/${object}/${ids[index]}/view')`;
      await route.fulfill({ contentType: 'text/html', body: `<dialog open><form>${controls}<button>Save</button><button type="button" onclick="this.closest('dialog').close()">Cancel</button></form></dialog><script>document.querySelector('form').onsubmit=async event=>{event.preventDefault();const fields=Object.fromEntries(new FormData(event.target));await capture(fields);${acknowledge}}</script>` });
    });
    await page.route('**/ui-api/records', route => route.fulfill({ json: { apiName: steps[0].object, id: ids[0] } }));
    await page.route('**/aura', route => route.fulfill({ json: { actions: [
      { id: 'unrelated', state: 'SUCCESS', returnValue: { id: ids[0] } },
      { id: 'create', state: 'SUCCESS', returnValue: { id: ids[1] } }
    ] } }));
    const checks = { exists: async () => false, read: async (_object: string, id: string) => writes[ids.indexOf(id)] };
    const mixedTypes = Object.fromEntries(steps.map((step, index) => [step.object, index === 3 ? 'Other' : 'Master']));
    await assert.rejects(executePlan(page, origin, { ...plan, intent: { ...plan.intent, recordType: mixedTypes } }, checks), /Step 4: runner requires Master/);
    await assert.rejects(executePlan(page, origin, plan, { ...checks, exists: async object => object === steps[3].object }), /Step 4: record name already exists/);
    assert.equal(writes.length, 0);
    const preview = await executePlan(page, origin, plan, checks, undefined, true);
    assert.equal(preview.size, 0);
    assert.equal(writes.length, 0);
    const events: string[] = [];
    const records = await executePlan(page, origin, plan, { ...checks, read: async (object, id) => {
      events.push(`read:${id}`);
      return checks.read(object, id);
    } }, (_alias, id) => events.push(`verified:${id}`));
    assert.deepEqual(events, ids.flatMap(id => [`read:${id}`, `verified:${id}`]));
    assert.equal(records.size, 4);
    assert.deepEqual(writes, [{ Name: 'Example account' }, { Name: 'Project Alpha' }, { Name: 'Login', D_Project__c: ids[1] },
      { Name: 'Login timeout', D_Requirement__c: ids[2], Severity__c: 'Critical' }]);
    writes.length = 3;
    await assert.rejects(executePlan(page, origin, plan, checks, undefined, false, ids.slice(0, 3)), /Step 1: confirmed record does not match/);
    assert.equal(writes.length, 3);
    const resumed = await executePlan(page, origin, plan, { ...checks, read: async (object, id) => ({ ...await checks.read(object, id), CreatedById: snapshot.context.principal }) }, undefined, false, ids.slice(0, 3));
    assert.deepEqual(resumed, records);
    assert.equal(writes.length, 4);
    writes.length = 0;
    await assert.rejects(executePlan(page, origin, plan, { ...checks, read: async (object, id) => ({ ...await checks.read(object, id), D_Project__c: ids[0] }) }), /Step 3.*verify D_Project__c.*reconcile/);
    assert.equal(writes.length, 3);
    writes.length = 0;
    await assert.rejects(executePlan(page, origin, plan, { ...checks, read: async () => { throw new Error('lost acknowledgement'); } }), /Step 1.*reconcile/);
    assert.equal(writes.length, 1);
  } finally { await browser.close(); }
});