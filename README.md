# Salesforce Metadata-Driven UI Automation

Write Salesforce Lightning workflows in controlled English, validate them offline, and review them against fresh org metadata. The Playwright runner can preview the first form without saving or, with `-Save`, create and verify the planned records in the pinned Developer Edition org.

**User guide:** [Read online or offline (HTML)](docs/user-guide.html) or [open the printable PDF](docs/user-guide.pdf). Includes the framework flow diagram, setup, sample workflow and troubleshooting.

**Maintainer guide:** [Framework file reference](docs/framework-reference.md) explains every project file, traces each command and follows the included ten-step scenario from English to verification.

## Quick start: no Salesforce login

Install Node.js 24 or later with npm. From PowerShell in the repository root:

```powershell
npm.cmd ci
npm.cmd run validate -- metadata/inventory.example.json scenarios/headed/cutover-english-V1.txt
```

Expected: ten steps checked against the example inventory, plus its fingerprint. No credentials are needed.

## Set up the live target

**1. Authenticate and confirm the org.** Install Salesforce CLI. Replace the placeholder below with the approved HTTPS My Domain origin (no trailing slash), then sign in as the designated test user. Adjust `$sf` if the CLI is installed elsewhere.

```powershell
$sf = 'C:\Program Files\sf\bin\sf.cmd'
$origin = 'https://YOUR-DOMAIN.my.salesforce.com'
& $sf org login web --instance-url $origin --alias dev-ui
& $sf data query --target-org dev-ui --query 'SELECT Id FROM Organization LIMIT 1'
```

Check the returned `Id` against the org you are authorized to test. This query confirms connectivity and the organization ID, **not** the signed-in user ID or locale. Confirm those separately with your Salesforce administrator. Live review needs API and metadata access; browser Save also needs create and field permissions on the target objects.

**2. Configure the local pins and browser.** Create the files only if missing; do not overwrite existing approvals:

```powershell
if (-not (Test-Path metadata/dev-ui.json)) {
	Copy-Item metadata/inventory.example.json metadata/dev-ui.json
}
if (-not (Test-Path metadata/dev-ui.origin.txt)) {
	Set-Content metadata/dev-ui.origin.txt -Value $origin -Encoding ascii
}
npx.cmd playwright install chromium
```

In `metadata/dev-ui.json`, set `context.org`, `context.principal`, and `context.locale` to the approved org ID, user ID, and locale. Check that `metadata/dev-ui.origin.txt` contains only the approved origin. Both files and generated plans are ignored by Git. Never use an authenticated handoff URL or token as the origin.

## Run a scenario from PowerShell

**1. Fetch object names.** After setup (and when the app tabs change), refresh the local inventory. `Salesfroce_Demp_App` is the example app's exact developer name; use the corresponding name for your app.

```powershell
npm.cmd run metadata:app -- --org dev-ui --app Salesfroce_Demp_App --fixture metadata/dev-ui.json
```

This writes configured object names to `metadata/dev-ui.json`. It does not retrieve field details or change Salesforce records.

**2. Select the scenario and test ID.** The [V1 cutover](scenarios/headed/cutover-english-V1.txt) has **10 records**: three Projects, three Requirements, and four Defects. The [other cutover](scenarios/headed/cutover-english.txt) has five. For a new live test, make an English copy, give every record an unused name, update all parent references, and point both variables at your new file and ID **before review**.

```powershell
$scenario = 'scenarios/headed/cutover-english-V1.txt'
$id = 'cutover-english-455'
```

**3. Validate offline, then review live.** Run each command only after the previous one succeeds.

```powershell
npm.cmd run validate -- metadata/dev-ui.json $scenario
npm.cmd run review -- --scenario $scenario --test-id $id
```

Validation checks syntax and app membership without a connection. Review uses `dev-ui` to check the supplied fields, record-type picklist choices, and parent links against fresh metadata. Inspect the printed steps. A fresh clone has no baseline: the first successful review creates `test-plans/<test-id>.json` locally. Later reviews reuse an identical plan or refresh compatible label changes. Changed data, relationships, field kinds or target require review; do not edit the baseline to bypass that check. Neither command saves records.

**4. Preview (optional, no Save).** Keep the same PowerShell window and variables:

```powershell
.\scripts\run-plan.ps1 -Scenario $scenario -TestId $id -Headed
```

`-Headed` shows Chromium. After checking all planned names for conflicts, the runner fills the **first form only** and cancels. It does not exercise later forms or Salesforce Save rules. If the example names already exist, preview stops too.

**5. Save and verify (writes to Salesforce).** Run this **only** for an authorized test with unused names and an existing matching reviewed plan. Do not replay previously saved sample records.

```powershell
.\scripts\run-plan.ps1 -Scenario $scenario -TestId $id -Headed -Save
```

For each step, the runner saves once, takes the record ID from the detail URL **or** a matching create response, then independently reads the record via the API. It reports `Verified` only after every supplied value and parent ID matches. Verified records remain in the org. An uncertain Save stops the run: inspect Salesforce before retrying, and never delete records solely by name. Do not run parallel writers against the same data. Remove a leftover run lock only after confirming the process stopped and reconciling its writes.

## Authoring a scenario

**English workflow:** Start from [the executable cutover example](scenarios/headed/cutover-english-V1.txt). Use a `.txt` file with one instruction per line and optional `Test: title`. This is controlled English, not unrestricted prose.

```text
Create a Project named "RH001-Release" with status "In Progress".
Create a Requirement named "RH001-Signoff" for Project "RH001-Release".
Create a Defect named "RH001-Blocking issue" for Requirement "RH001-Signoff" with severity "Critical".
Set its description to "Approval cannot be recorded."
```

Use `Create an Account`, `Create a Project`, `Create a Requirement`, or `Create a Defect` with a quoted record name. Project status and Defect severity take quoted picklist values; `completed Project` and `critical Defect` are also supported. Link a Requirement to its Project or a Defect to its Requirement using the earlier record's type and exact quoted name. Use distinct names within each type. The runner does not search Salesforce for a parent by name: it uses the ID verified for that earlier step. Use the description instruction immediately after a Defect. Missing or ambiguous parents stop the run.

To inspect live metadata **without creating a baseline**:

```powershell
npm.cmd run discover -- --org dev-ui --scenario scenarios/headed/cutover-english-V1.txt
```

Discovery reads the signed-in user's context, describes each distinct scenario object once, and requests UI API picklist values only for referenced picklists under the user's default record type. These responses stay in memory. The org user needs API access and permission to the objects. Discovery validates supplied fields, not all layout requirements or Salesforce validation rules. Text, lookup and single picklist metadata are supported; other requested types (such as Opportunity CloseDate) fail with the step and field type. Metadata support does not imply an implemented browser handler.

The browser runner supports Master record types and requires explicit, unused record names. Use approved test data only: authored values are stored in the local baseline.

## Test the framework itself

```powershell
npm.cmd run typecheck
npm.cmd test
```

These are local regression checks, not live scenario execution. Browser tests use local forms and need Chromium but no Salesforce login. On Linux, install Chromium system dependencies with `npx playwright install --with-deps chromium`.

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

1. Authenticate separate API and browser sessions with managed credentials. Bind environment policy to verified org identity and deny production writes by default. Never commit tokens or browser storage state.
2. Validate layout-required fields before first Save and bind the browser session to the freshly discovered context. Never replay a plan after a failed refresh.
3. Certify live Save transitions and field interactions across supported Lightning layouts, add date support, and implement automated interrupted-save reconciliation without persisting a ledger of live record IDs. Do not delete records of uncertain ownership.
4. Certify multi-page workflows, permission boundaries, the 21st supported object without driver edits, 100 objects / 1,000 fields, API budgets and parallel isolation in approved environments. Fixtures do not substitute for client sandbox evidence.
5. Deliver release pipelines, redacted reporting, retention policies, rollback and operator runbooks. Publish supported Salesforce releases and page types with measured reliability and performance thresholds.

## License

[Apache License 2.0](LICENSE)