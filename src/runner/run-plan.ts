/**
 * Browser entry point invoked by the PowerShell wrapper. Accepts the authenticated
 * handoff on stdin, checks the pinned target, and refreshes the plan before launch.
 * Preview cancels the first form; --save requires a reviewed plan and retains verified records.
 */
import { text } from 'node:stream/consumers';
import { open, readFile, rm } from 'node:fs/promises';
import { Org } from '@salesforce/core';
import { chromium, type Browser } from 'playwright';
import { inventorySchema } from '../metadata/snapshot.ts';
import { salesforceReader } from '../metadata/salesforce.ts';
import { prepareForRun } from './prepare.ts';
import { formatReview, readScenario, withSourceLine } from './scenario-input.ts';
import { executePlan } from '../ui/execute-plan.ts';

let lockPath: string | undefined;
let browser: Browser | undefined;
let lock: Awaited<ReturnType<typeof open>> | undefined;
let stage = 'check arguments, CLI handoff and pinned org/user';
try {
  const { scenario, testId, save, headed, confirmedPrefix } = parseRunArguments(process.argv.slice(2));
  const input = await readScenario(scenario).catch(error => {
    stage = error instanceof Error ? error.message : 'read scenario';
    throw error;
  });
  stage = 'check local target configuration and authenticated handoff';
  const { entry, connection, reader, identity } = await verifyTarget(await text(process.stdin));
  const origin = entry.origin;
  const lightning = origin.replace('.my.salesforce.com', '.lightning.force.com');
  lockPath = `test-plans/${identity.org}.run.lock`;
  stage = 'refresh plan (check discovery diagnostics with the discover command)';
  const { status, plan } = await prepareForRun(testId, input.scenario, reader, 'test-plans', save).catch(error => {
    if (error instanceof Error && /^(Step |Review this scenario|Test intent)/.test(error.message)) stage = withSourceLine(error, input.lines);
    throw error;
  });
  if (plan.intent.context.org !== identity.org || plan.intent.context.principal !== identity.principal) throw new Error();
  console.log(`Plan ${status}: test-plans/${testId}.json`);
  console.log(formatReview(plan.intent.steps, (index, field) => plan.locators[plan.intent.steps[index].object][field].label));
  stage = `acquire ${lockPath}; check for an active or interrupted run`;
  lock = await open(lockPath, 'wx');
  stage = 'open authenticated Lightning';
  browser = await chromium.launch({ headless: !headed });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(entry.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForURL(url => [origin, lightning].includes(url.origin) && url.pathname.startsWith('/lightning/'), { timeout: 60000 });
  stage = 'check existing names and run the prepared steps';
  try {
    await executePlan(page, lightning, plan, recordChecks(connection),
      (alias, id) => console.log(`Verified ${alias}: ${id}`), !save, confirmedPrefix);
  } catch (error) {
    if (error instanceof Error && /^Step \d+[: (]/.test(error.message)) stage = error.message;
    throw error;
  }
  console.log(save ? `Verified ${plan.intent.steps.length} saved records. Records retained in dev-ui.` : 'Preview passed: filled the first form and canceled. No records saved.');
} catch {
  console.error(`Run stopped: ${stage}`);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally {
    if (lock && lockPath) { await lock.close(); await rm(lockPath); }
  }
}

/** Parses the wrapper's flags without reading the scenario, handoff or Salesforce authorization. */
function parseRunArguments(args: string[]) {
  const [scenario, testId, ...flags] = args;
  const prefix = flags.find(flag => flag.startsWith('--confirmed-prefix='));
  if (!scenario || !testId || flags.some(flag => flag !== prefix && !['--save', '--headed'].includes(flag))) throw new Error();
  return { scenario, testId, save: flags.includes('--save'), headed: flags.includes('--headed'),
    confirmedPrefix: prefix?.slice('--confirmed-prefix='.length).split(',') };
}

/** Binds the browser handoff and independent API identity to the pinned target before plan preparation. */
async function verifyTarget(handoff: string) {
  const pin = inventorySchema.parse(JSON.parse(await readFile(new URL('../../metadata/dev-ui.json', import.meta.url), 'utf8')));
  const origin = (await readFile(new URL('../../metadata/dev-ui.origin.txt', import.meta.url), 'utf8')).trim();
  if (!/^https:\/\/[a-z0-9.-]+\.my\.salesforce\.com$/i.test(origin)) throw new Error();
  const { result } = JSON.parse(handoff);
  const entry = new URL(result.url);
  const org = await Org.create({ aliasOrUsername: 'dev-ui' });
  if (entry.origin !== origin || result.orgId !== pin.context.org || !result.username || result.username !== org.getUsername()) throw new Error();
  const connection = org.getConnection();
  const reader = await salesforceReader('dev-ui');
  const identity = await reader.identity();
  if (identity.org !== pin.context.org || identity.principal !== pin.context.principal) throw new Error();
  return { entry, connection, reader, identity };
}

/** Supplies the browser executor with API checks independent of the Lightning form. */
function recordChecks(connection: ReturnType<Org['getConnection']>): Parameters<typeof executePlan>[3] {
  return {
    async exists(object, name) {
      return (await connection.sobject(object).find({ Name: name }, 'Id').limit(1)).length !== 0;
    },
    async read(object, id, fields) {
      return connection.sobject(object).retrieve(id, { fields });
    }
  };
}