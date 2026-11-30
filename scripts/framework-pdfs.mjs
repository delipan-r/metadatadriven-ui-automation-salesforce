/** Renders the embedded target and implementation briefs as PDFs under docs/ using local Chromium. */
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const briefs = [
  {
    key: 'target', tag: 'Target architecture', title: 'From English to a verified UI test',
    intro: 'One live run should discover the fields it needs, prepare only that test, and verify what Salesforce actually saved.',
    flow: ['Interpret English', 'Discover live', 'Compare test JSON', 'Run Playwright'],
    detail: ['Resolve actions, references and expected results. Stop for ambiguity.', 'Verify the org and user. Read field, layout and record-type metadata into memory.', 'Create, reuse or refresh one plan per stable test ID. Stop for meaning changes.', 'Resolve unique controls, save once, reopen by ID and check relationships.'],
    note: 'Stop before opening the browser if authorization, metadata, supported controls or plan publication fails. An old JSON file is never permission to run.',
    rows: [
      ['Authoring', 'Use an approved English interpreter. Let it propose business actions, not selectors, executable code or credentials. Confirm ambiguous parents and changed assertions.'],
      ['Persistence', 'Keep only approved test data, scoped locator hints, target bindings, actions and assertions. Do not store raw API responses, authentication links, browser state or saved record IDs.'],
      ['Refresh', 'Make fresh, relevant API calls even on a cache hit. A renamed label can change the locator. A removed severity must block execution, not change the requested value.'],
      ['Acceptance journey', 'Create Project, linked Requirement, linked Defect and a separate Opportunity. Confirm parent IDs, severity, stage and close date. Clean up only confirmed run-owned records.']
    ],
    footer: 'Release gates: prove refresh and retention first; then one interrupted Project save; then the four-record journey, parallel isolation, and enterprise certification.'
  },
  {
    key: 'implemented', tag: 'Implemented architecture', title: 'From a scenario to a current test plan',
    intro: 'The review command translates controlled English and validates it against live Salesforce metadata without opening a browser.',
    flow: ['English scenario', 'Salesforce APIs', 'Preflight checks', 'Prepare test JSON'],
    detail: ['Read create steps, field data and aliases. Select the distinct objects.', 'Read identity, Describe per object and requested default-record-type picklists.', 'Check object and field access, allowed values and references to prior steps.', 'With --test-id, compare and atomically publish only that test. No record writes.'],
    note: 'Browser preview refreshes the plan and checks for name conflicts, then fills and cancels the first form. It does not save records or exercise later steps.',
    rows: [
      ['Available today', 'Offline validation, read-only live discovery, test-specific preparation and Playwright execution of the prepared plan. Salesforce SDK handles the authorized connection.'],
      ['Preparation rules', 'Fresh reads on each invocation. Same plan: no rewrite. Label change: replace. Intent, field kind or target change: refuse. The CLI cannot export raw discovery snapshots.'],
      ['Verified evidence', 'Two live Developer Edition preparations of the delivery scenario returned created, then unchanged. Regression coverage checks repeated discovery, renamed labels, denied access and preservation of the prior plan.'],
      ['Execution', 'Preview fills the first form without saving. An opt-in Save uses a matching plan, verifies records by ID and retains them. Unrestricted English, date controls and automatic cleanup are not supported.']
    ],
    footer: 'Try it: npm.cmd run review -- --scenario scenarios/headed/cutover-english.txt --test-id npl1123-cutover'
  }
];

/** Escapes brief copy for insertion as HTML text, not as markup. */
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const directory = new URL('../docs/', import.meta.url);
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
try {
  for (const brief of briefs) {
    const page = await browser.newPage();
    await page.setContent(`<html lang="en"><head><meta charset="utf-8"><title>${brief.tag}</title><style>
    @page{size:A4 landscape;margin:13mm}*{box-sizing:border-box}body{margin:0;color:#152d36;font:11pt/1.35 'Segoe UI',sans-serif}header{border-top:5px solid #176c63;padding-top:8px}small{color:#176c63;font-weight:700;text-transform:uppercase}h1{font-size:26pt;margin:6px 0}p{margin:4px 0 16px}.flow{display:flex;gap:18px;margin:10px 0}.node{flex:1;background:#eef4f3;border-top:3px solid #238174;padding:10px;position:relative;font-size:10pt}.node:not(:last-child):after{content:'→';position:absolute;right:-16px;top:35%;color:#176c63}.node b{display:block;margin-bottom:5px}.note{border-left:4px solid #c9892a;background:#fff6e6;padding:8px 12px;margin:12px 0}h2{font-size:13pt;margin:10px 0 4px}table{width:100%;border-collapse:collapse;font-size:10.5pt}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #d6dfde;padding:6px}th{width:16%}footer{margin-top:12px;font-size:10pt;color:#31454d}</style></head><body>
    <header><small>Salesforce UI automation &nbsp; / &nbsp; ${brief.tag}</small><h1>${brief.title}</h1><p>${brief.intro}</p></header>
    <h2>Execution flow</h2><div class="flow">${brief.flow.map((label,index)=>`<div class="node"><b>${index+1}. ${label}</b>${escape(brief.detail[index])}</div>`).join('')}</div>
    <div class="note">${escape(brief.note)}</div><h2>Capabilities and boundaries</h2><table>${brief.rows.map(([label,body])=>`<tr><th>${label}</th><td>${escape(body)}</td></tr>`).join('')}</table><footer>${escape(brief.footer)}</footer></body></html>`);
    const path = fileURLToPath(new URL(`framework-${brief.key}.pdf`, directory));
    await page.pdf({ path, preferCSSPageSize: true, printBackground: true, tagged: true });
    console.log(path);
    await page.close();
  }
} finally { await browser.close(); }