# Salesforce Metadata-Driven UI Automation

Write Salesforce Lightning workflows in controlled English, validate them offline, and review them against fresh org metadata. The Playwright runner can preview the first form without saving or, with `-Save`, create and verify the planned records in the pinned Developer Edition org.

**User guide:** [Read online or offline (HTML)](docs/user-guide.html) or [open the printable PDF](docs/user-guide.pdf). Includes the framework flow diagram, setup, sample workflow and troubleshooting.

**Maintainer guide:** [Framework file reference](docs/framework-reference.md) explains every project file, traces each command and follows the included ten-step scenario from English to verification.

## Quick start

Requires Node.js 24+ and npm. From the repository root:

```sh
npm ci
npm run validate -- metadata/inventory.example.json scenarios/headed/cutover-english-V1.txt
```

Expected: ten steps checked against the example inventory, plus its fingerprint. No credentials are needed.

**Local setup for live runs:** Authorize Salesforce CLI as `dev-ui` for your approved test org and user. On a fresh clone copy `metadata/inventory.example.json` to `metadata/dev-ui.json`; replace the example `context.org`, `context.principal` and `context.locale` with the independently confirmed organization ID, user ID and locale. Create `metadata/dev-ui.origin.txt` with one line: the approved HTTPS My Domain origin (for example `https://YOUR-DOMAIN.my.salesforce.com`, no trailing slash). Both files and generated test plans are ignored by Git. Never include a login handoff URL, session ID or OAuth token.

Fetch the app's configured object names with `npm.cmd run metadata:app -- --org dev-ui --app Salesfroce_Demp_App --fixture metadata/dev-ui.json` (use your app's exact developer name). Live review reads field details separately. A fresh clone has no approved baseline: review the scenario with its test ID before any Save.

```sh
npx playwright install chromium
npm run typecheck
npm test
```

On Linux runners, install Chromium system dependencies as well (`npx playwright install --with-deps chromium`). Browser tests render local forms in headless Chromium; they do not use a Salesforce login.

## Authoring a scenario

**English workflow:** Start from [the executable cutover example](scenarios/headed/cutover-english-V1.txt). Use a `.txt` file with one instruction per line and optional `Test: title`. This is controlled English, not unrestricted prose.

```text
Create a Project named "RH001-Release" with status "In Progress".
Create a Requirement named "RH001-Signoff" for Project "RH001-Release".
Create a Defect named "RH001-Blocking issue" for Requirement "RH001-Signoff" with severity "Critical".
Set its description to "Approval cannot be recorded."
```

Use `Create an Account`, `Create a Project`, `Create a Requirement`, or `Create a Defect` with a quoted record name. Project status and Defect severity take quoted picklist values; `completed Project` and `critical Defect` are also supported. Link a Requirement to its Project or a Defect to its Requirement using the earlier record's type and exact quoted name. Use distinct names within each type. The runner does not search Salesforce for a parent by name: it uses the ID verified for that earlier step. Use the description instruction immediately after a Defect. Missing or ambiguous parents stop the run.

From PowerShell, review every record, value and parent in plain English. The first command below is offline; the second uses live metadata and prepares the internal baseline for the test ID. Neither saves Salesforce records.

```powershell
$scenario = 'scenarios/headed/cutover-english-V1.txt'
$id = 'cutover-english-455'
npm.cmd run validate -- metadata/dev-ui.json $scenario
npm.cmd run review -- --scenario $scenario --test-id $id
```

For a **new** live test, use unused record names in your English file and a new test ID. The example matches previously retained records, so do not replay it expecting new ones. After checking the live review, run ` .\scripts\run-plan.ps1 -Scenario $scenario -TestId $id -Headed -Save` from the repository root. Without `-Save`, the script previews only the first form. An English Save requires an existing matching baseline and fresh discovery; authors never edit the baseline.

To discover metadata directly from an org already authorized via Salesforce CLI:

```powershell
npm.cmd run discover -- --org dev-ui --scenario scenarios/headed/cutover-english-V1.txt
```

Discovery reads the signed-in user's context, describes each distinct scenario object once, and requests UI API picklist values only for referenced picklists under the user's default record type. These responses stay in memory. The org user needs API access and permission to the objects. Discovery validates supplied fields, not all layout requirements or Salesforce validation rules. Text, lookup and single picklist metadata are supported; other requested types (such as Opportunity CloseDate) fail with the step and field type. Metadata support does not imply an implemented browser handler.

Add `--test-id cutover-english-455` to compare against the included cutover plan. Plans contain target context, actions and data, record types and derived field hints (type and accessible label). Use approved test data, never secrets. Label changes refresh the plan atomically; unchanged plans are not rewritten. Changed steps, field kinds, data or target require review; use a new ID for a separately reviewed test. A per-ID lock rejects concurrent preparation; after an interruption, verify no preparation is running before removing a leftover lock or temporary file.

## Run the generated plan

From PowerShell at the repository root, with Salesforce CLI authorized as `dev-ui`:

```powershell
.\scripts\run-plan.ps1 -Scenario scenarios/headed/cutover-english-V1.txt -TestId cutover-english-455 -Headed
```

Pass both arguments for this example: the wrapper defaults to a different scenario and ID. It refreshes the plan from live metadata before launching Chromium. Without `-Save`, it fills the first form and cancels if preflight passes. For a separately reviewed English test with unused names, specify `-Scenario` and `-TestId` and opt in to writes with `-Save`. Do not run parallel writers from separate workspaces against the same data.

The runner requires Master record types, explicit names not already present, and exact accessible field labels. It selects picklist values by API value and lookup options by record ID. After each Save it requires a record-detail URL and independently reads the record by ID to verify every supplied field. Unsupported Lightning markup or an unconfirmed Save stops the run; it never substitutes a same-name lookup result or retries Save. A preview does not test later steps or org validation rules.

**Partial runs:** verified records are printed as they complete and remain in the org. If execution stops, inspect those records and the failed step in Salesforce before retrying. Do not delete records solely by matching their name. A leftover `test-plans/*.run.lock` after a process interruption must only be removed after confirming the process is stopped and reconciling any writes. A repeat run with existing names is refused, not treated as a successful replay.

## Module boundaries

| Path | Responsibility |
| --- | --- |
| `metadata/` | Names-only app inventory and a separate detailed offline example. Neither contains DOM selectors. |
| `src/metadata/` | Metadata schemas, live Salesforce reads, and scenario-scoped discovery. |
| `scenarios/` | Business workflows for standard and custom objects. |
| `src/runner/` | Parse and validate scenarios against one snapshot; report field and reference errors before a browser starts. |
| `src/ui/` | Executes the prepared plan in Lightning: fills forms, resolves parent lookups by ID, and verifies saved fields. Preview cancels the first form. |
| `tests/` | Contract, scenario and browser regressions. |

## Enterprise release gates still open

Project license: [Apache License 2.0](LICENSE).

1. Authenticate separate API and browser sessions with managed credentials. Bind environment policy to verified org identity and deny production writes by default. Never commit tokens or browser storage state.
2. Validate layout-required fields before first Save and bind the browser session to the freshly discovered context. Never replay a plan after a failed refresh.
3. Certify live Save transitions and field interactions across supported Lightning layouts, add date support, and implement automated interrupted-save reconciliation without persisting a ledger of live record IDs. Do not delete records of uncertain ownership.
4. Certify multi-page workflows, permission boundaries, the 21st supported object without driver edits, 100 objects / 1,000 fields, API budgets and parallel isolation in approved environments. Fixtures do not substitute for client sandbox evidence.
5. Deliver release pipelines, redacted reporting, retention policies, rollback and operator runbooks. Publish supported Salesforce releases and page types with measured reliability and performance thresholds.