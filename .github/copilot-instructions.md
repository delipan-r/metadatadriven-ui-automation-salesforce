# Keep agent changes within the request

- Treat requests to explain, summarize, compare, or review as read-only unless the user also asks for edits.
- Before editing, identify the requested outcome and the smallest check that would demonstrate it. For each proposed change, ask: would leaving it out prevent the outcome, break an existing safeguard, or leave the change unverified? If not, leave it out.
- Prefer an existing scenario step or handler. For example, adding another Critical Defect to the [cutover scenario](../scenarios/headed/cutover-english-V1.txt) requires one scenario step and offline validation, not a severity helper, an executor change, or a live Save.
- Do not add speculative abstractions, flags, retries, logging, or dependencies. Ask before adding a dependency or widening scope. Preserve existing safeguards, including independent record verification and stopping after an uncertain Save.
- Leave unrelated formatting, refactors, generated documents, and other people's edits untouched. Report unrelated issues separately; do not fix them as part of the task.
- Use focused local checks. Do not write to a live Salesforce org, commit, or push without explicit user authorization for that action.
- Before finishing, review your own diff, including new files. Each changed file must support the requested outcome or its verification. Remove only your own unrelated additions, report what was checked, and stop.

## Framework change gate

- Treat scenario requests as permission to edit the requested scenario, not the shared framework. If existing steps cannot express the request, explain the limitation and ask whether to extend the framework. Do not implement the extension on an assumption.
- When a request is vague (for example, "fix this test" or "make metadata more flexible"), inspect and diagnose read-only. Report the first concrete mismatch, or ask for a failing scenario if none is available. Do not edit the framework until the intended behavior, affected scope, and acceptance check are clear and the user explicitly requests that framework change.
- When the cause is uncertain, say what is known, what is only a hypothesis, and what check would distinguish the two.
- Protect metadata behavior wherever it is implemented: schemas and readers in `src/metadata/`, inventory refresh and target pins, preflight validation, and plan comparison. Do not bypass these protections indirectly by changing a caller, weakening a regression test, editing a fixture to hide a failure, or regenerating an approved baseline.
- Example: if a scenario uses a picklist value that discovery rejects, report the field, rejected value, and applicable record type where known. Ask whether the scenario value is wrong or discovery returned the wrong allowed values. Do not loosen validation to make the scenario pass.

## Salesforce framework rules

- Keep authored tests in controlled-English `.txt` scenarios. Do not require testers to supply selectors, Salesforce API names, record IDs, or generated plan JSON. An object appearing in the app inventory does not make it a supported scenario action.
- Change the layer that owns the behavior: wording in the parser, field and relationship checks in preflight, Salesforce metadata reads in the reader, and Lightning interactions in the executor. Reuse the relevant field handler instead of branching on a test ID or record name. See the [framework reference](../docs/framework-reference.md) for module and test ownership.
- Keep offline validation offline. For live review and execution, discover only the objects and picklists the scenario uses. Reuse each object's Describe and each record-type-specific picklist read within a discovery pass; do not treat yesterday's inventory as current field metadata.
- Keep one generated baseline per test ID. Allow a compatible label refresh, but never silently overwrite changes to the target, steps, values, field kinds, record types, or parent relationships. Do not hand-edit a plan or repin the target to make a run pass.
- Keep record creation in the UI. Preview fills and cancels the first form only. Save requires explicit opt-in and a matching reviewed plan: check for name conflicts, click Save once per record, then read the record by ID and compare all supplied values, including parent IDs. Stop on uncertainty; do not retry or fall back to an API create.
- Test framework changes with synthetic fixtures or a simulated Salesforce boundary. Keep real target pins, generated plans, credentials, and authenticated browser URLs out of source control; never log credentials or handoff URLs.