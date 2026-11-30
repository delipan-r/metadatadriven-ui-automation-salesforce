# Framework file reference

Start with **Command paths** to follow a run. Use the **File index** to find the module responsible for a particular decision. Commands below use PowerShell from the project root with Node.js 24 or later. Offline validation needs installed dependencies but no Salesforce login; live commands use the Salesforce CLI authorization for `dev-ui`. Do not print or store the authenticated browser handoff URL.

## Command paths

For the scenario and baseline included in this workspace:

```powershell
$scenario = 'scenarios/headed/cutover-english-V1.txt'
$id = 'cutover-english-455'
```

| Task | Command | Execution order and effects |
| --- | --- | --- |
| Validate offline | `npm.cmd run validate -- metadata/dev-ui.json $scenario` | Offline CLI reads the English and inventory, checks syntax and object membership, and prints the steps and input fingerprint. No network, plan write, or browser. With a detailed v1 snapshot instead, it also validates supplied field data. |
| Refresh app inventory | `npm.cmd run metadata:app -- --org dev-ui --app Salesfroce_Demp_App --fixture metadata/dev-ui.json` | Check authenticated identity against the existing fixture, find the app by its exact developer name, collect configured object tabs, then atomically replace the local inventory. No field discovery or Salesforce record writes. |
| Discover without a baseline | `npm.cmd run discover -- --org dev-ui --scenario $scenario` | Parse English, read live metadata for referenced objects and fields, validate, print review. No plan write or browser. |
| Review a test ID | `npm.cmd run review -- --scenario $scenario --test-id $id` | Same live discovery through plan preparation. Compare to the baseline for this ID; create, leave unchanged, refresh compatible changes, or refuse. Only the local baseline may change. `review` supplies `--org dev-ui`; `--test-id`, not the command name, selects baseline handling. |
| Preview | `.\scripts\run-plan.ps1 -Scenario $scenario -TestId $id -Headed` | Get CLI handoff, verify target, prepare from fresh metadata, acquire the org run lock, check planned names, fill the first form, then cancel. May prepare a local baseline; no Salesforce record writes. Existing names can prevent even a preview. |
| Save | Add `-Save` to the wrapper command **only for an authorized scenario with unused names and an existing matching reviewed ID**. | Run the same preflight, then submit each step once. Read each saved record back through the API before continuing. Salesforce records remain in the org. `-Headed` changes visibility, not permission to save. |

Pass both `-Scenario` and `-TestId` for this example: the wrapper's built-in defaults refer to a different scenario/ID pair. Do not replay the included names as a new live test. After an uncertain Save, reconcile the result in Salesforce rather than retrying. A confirmed prefix is for resuming **known, verified** earlier steps, not for skipping checks or guessing which writes succeeded.

## Worked example

1. The [authored cutover](../scenarios/headed/cutover-english-V1.txt) asks for three Projects, three Requirements and four Defects. The parser resolves statements such as `for Project "NPL457-Planning"` to references to earlier steps. The tester supplies business names and values, not selectors or record IDs.
2. Discovery describes each distinct object once per invocation. It reads values for the referenced picklists under the user's default record type, then validates fields, choices and lookup targets. The resulting detailed snapshot stays in memory; the app inventory is not a cache of those answers.
3. The locally generated plan keeps ten ordered steps but only eight locator hints: two Project fields, two Requirement fields and four Defect fields. A hint belongs to an object **and** a field: `Name` has different labels on different objects. Only step 10 requests `Description__c`; storing its hint does not cause other steps to fill it.
4. All ten steps share `recordType: "Master"`. If discovered types differ, the plan stores an object-to-type map instead; the current browser runner refuses non-`Master` steps. A compatible label rename can refresh the plan. Changes to intent, target context, relationships, record types or field kinds do not silently overwrite the baseline. Older v1/v2 baselines are compared against fresh discovery before migration.
5. On an explicit Save, a verified parent ID supplies the child's lookup. The runner verifies the child's stored lookup ID, not merely its displayed parent name. Preview ends after the first form, so it does not prove that later steps or Salesforce validation rules will succeed.

## File index

### Runtime modules

| File | Called by | Responsibility, input and result |
| --- | --- | --- |
| [scenario-input.ts](../src/runner/scenario-input.ts) | Offline CLI, review CLI, browser runner | `readScenario` reads authored `.txt`; `parseEnglish` produces ordered create steps and source-line mapping. Resolves earlier parents, rejects ambiguous instructions, formats reviews and maps step errors back to the author. Start here to change the English vocabulary. |
| [cli.ts](../src/runner/cli.ts) | `validate` | Dispatches on the local metadata format: v2 checks membership; v1 runs detailed preflight. Prints the review and SHA-256 fingerprint of the input metadata bytes. Never prepares a plan. |
| [discover-cli.ts](../src/runner/discover-cli.ts) | `review` and `discover` | Connects the parser, live reader and review output. Without a test ID, calls discovery directly; with one, calls `prepareForRun`. Reports errors without launching a browser. |
| [app-fixture-cli.ts](../src/runner/app-fixture-cli.ts) | `metadata:app` | Reads the existing context pin and UI API app navigation; deduplicates and sorts accessible object names. Writes a validated inventory through a temporary file and rename. App membership does not imply English or UI support. |
| [snapshot.ts](../src/metadata/snapshot.ts) | Discovery, offline CLI, inventory refresh, tests | Zod contracts for the detailed snapshot and names-only inventory, including API names and context. Defines accepted data shapes; makes no Salesforce requests. |
| [salesforce.ts](../src/metadata/salesforce.ts) | Review CLI and browser runner | `salesforceReader` adapts the CLI-authorized Salesforce SDK connection to identity, object Describe and record-type-specific picklist reads. This is the live API boundary for scenario metadata. |
| [discover.ts](../src/metadata/discover.ts) | Review CLI or plan preparation | `discoverScenario` uses a `MetadataReader` to build the scenario-scoped snapshot, then validates the scenario. Tests can supply a reader without contacting an org. |
| [preflight.ts](../src/runner/preflight.ts) | Discovery and detailed offline validation | `scenarioSchema` defines internal create instructions. `validateScenario` checks requested fields, picklist values and references to earlier records of the correct object. Does not inspect the DOM or predict server-side validation rules. |
| [prepare.ts](../src/runner/prepare.ts) | Review CLI and browser runner | `prepareForRun` performs fresh discovery under a per-test-ID lock, compares intent and hints, and returns the prepared plan and status. Compatible changes use atomic replacement; unchanged content is not rewritten. `prepareTest` returns just the status. |
| [run-plan.ts](../src/runner/run-plan.ts) | PowerShell wrapper | Consumes handoff on stdin, checks the pinned origin/org/user, prepares the plan, acquires an org-level run lock and launches Chromium. Supplies API callbacks to check names and retrieve records by ID. Closes the browser and releases its lock on exit. |
| [execute-plan.ts](../src/ui/execute-plan.ts) | Browser runner | `executePlan` checks record types and names, then fills Lightning text, single-picklist and lookup fields. In Save mode it captures the created ID and independently verifies supplied values; ambiguous outcomes stop execution. Start here for form interaction issues. |

### Tooling and configuration

| File | What it controls |
| --- | --- |
| [run-plan.ps1](../scripts/run-plan.ps1) | Windows browser entry point. Accepts `-Scenario`, `-TestId`, `-Headed`, `-Save` and optional comma-separated `-ConfirmedPrefix`. Locates `sf.cmd` and pipes its authenticated handoff to the Node runner. |
| [framework-pdfs.mjs](../scripts/framework-pdfs.mjs) | Documentation tooling: uses Playwright to render architecture briefs. It is not a scenario runner or the source of live discovery data. |
| [package.json](../package.json) | Node version, ESM mode, npm scripts and direct dependencies: Salesforce SDK, Playwright, Zod and development tools. Consult this file for the actual command entry points. |
| [package-lock.json](../package-lock.json) | npm-generated dependency resolution used by `npm ci`. Update through npm when dependencies change. |
| [tsconfig.json](../tsconfig.json) | Compiler settings for strict TypeScript checking. `npm.cmd run typecheck` checks the project without emitting JavaScript. |
| [.gitignore](../.gitignore) | Version-control exclusion rules. Not a runtime access or data-retention control. |

### Inputs and generated data

| File | Who maintains it and who reads it |
| --- | --- |
| [inventory.example.json](../metadata/inventory.example.json) | **Inventory, `schemaVersion: 2`.** Copy to the ignored `metadata/dev-ui.json` for live setup. The app refresh command writes configured object names and preserves the pinned context. `org` is the organization ID, `principal` is the user ID, and `locale` is the user's locale. The browser runner also requires the ignored `metadata/dev-ui.origin.txt`. |
| [example.json](../metadata/example.json) | **Detailed snapshot, `schemaVersion: 1`.** Local example of object and field metadata for offline validation. Unlike the inventory, it can describe kinds, lookup targets and picklist choices. It is not an authority for live execution. |
| [cutover-english-V1.txt](../scenarios/headed/cutover-english-V1.txt) | **Author-edited input.** Controlled-English instructions for the ten-step scenario. The filename suffix does not select the plan format or the test ID. |
| `test-plans/<test-id>.json` | **Generated execution plan, `version: 3`.** One ignored local baseline per stable test ID, containing approved intent and derived field hints. Review generates it; authors edit the English instead. Do not put secrets into authored values: those values appear in the plan. |

### Tests

Run `npm.cmd test` for the configured suite or `node --test tests/prepare.test.ts` for the plan contract alone. The regression tests use local data or simulated boundaries, not live Salesforce writes.

| File | Behavior under test |
| --- | --- |
| [scenario-input.test.ts](../tests/scenario-input.test.ts) | English parsing, exact parent references, diagnostics and mapping validation errors to source lines. |
| [snapshot.test.ts](../tests/snapshot.test.ts) | Detailed metadata contract, supported version and rejection of unexpected properties. |
| [preflight.test.ts](../tests/preflight.test.ts) | Field availability, allowed picklist choices, lookup targets and ordering of parent references. |
| [discover.test.ts](../tests/discover.test.ts) | Scenario-scoped discovery, repeated-object/picklist reads and review behavior on authentication failure. |
| [prepare.test.ts](../tests/prepare.test.ts) | Baseline creation, migration, unchanged reuse, label refresh, incompatible changes and preservation of prior approval. |
| [execute-plan.test.ts](../tests/execute-plan.test.ts) | Real Chromium against local simulated forms: checks saved values and lookup IDs, and stops on conflicts or uncertain Saves. Not certification of a live Lightning layout. |
| [delivery.json](../tests/fixtures/delivery.json) | Synthetic detailed metadata for repeatable offline tests. It is not the `dev-ui` inventory and should not be refreshed from the org. |

### Documentation and design assets

| File | Use |
| --- | --- |
| [README.md](../README.md) | Installation, tester quick start, supported workflow and open release gates. |
| [framework-reference.md](framework-reference.md) | This maintainer reference: commands, data contracts and file ownership. Update when adding a module or changing a command or plan format. |
| [user-guide.html](user-guide.html) and [user-guide.pdf](user-guide.pdf) | Browser-readable and printable tester guides. Use the current command paths above for the included scenario. |
| [target-workflow.png](target-workflow.png) and [Technical flow.png](Technical%20flow.png) | Workflow and technical-flow illustrations. These are documentation assets, not runtime inputs. |
| [Plan.txt](../Plan.txt) | Historical design brief. Proposed capabilities are not evidence of implemented behavior. |