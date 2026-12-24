# Proposal

## Why

The workflow checks each verdict of the arbiter in code, and an answer of the user cannot change those rules. In section 11 of `improve-run-feedback`, the user answered "I override the rules" to get a fix for a SUGGESTION. The workflow rejected the verdict `fix`, and it also rejected `commit` because of a failed check. No answer could continue the run.

## What Changes

- The user can override three rules with an answer:

  | Name | Rule that no longer applies |
  | --- | --- |
  | `fix-suggestion` | A SUGGESTION alone does not start a fix round. |
  | `commit-failed-check` | A batch does not commit while a check of the review fails. |
  | `defer-critical` | A CRITICAL finding cannot become a gap, a task or a project task. |

- The user names the rule explicitly: with `--override <rule>` on the command line, or with a field in Studio. The workflow never reads an override out of the text.
- Each question that goes back to the arbiter lists the rules that the user can override at that point, with the findings or checks.
- An override applies only to the review that the question is about. It permits a verdict. It does not force one.
- `answers.json`, `approved.json` and a new report section "Overridden rules" show each override.
- All other rules stay fixed, for example the rules for valid IDs, for the test commands and for the specs.

## Capabilities

### New Capabilities

- `rule-overrides`: which workflow rules the user can override, how the user does it, how long an override applies, and where it is on record.

### Modified Capabilities

None.

## Impact

- **Order**: implement this change after `improve-run-feedback` is merged and archived. It uses the answer records and the command line of that change. The order with `agent-profiles` and `add-usage-limits` is free.
- **Code**: `schemas.ts`, `roles.ts`, `workflow.ts`, `runs.ts`, `run.ts`, `cli.ts` and `templates.ts`.
- **Dependencies**: none.
- **Data**: the run state, `answers.json` and `approved.json` get optional fields. Waiting runs and old records stay valid.
- **Documents**: `README.md` and the usage text.
