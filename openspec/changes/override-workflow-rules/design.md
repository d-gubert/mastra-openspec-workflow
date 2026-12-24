# Design

## Context

See proposal.md for the motivation. This design uses the code of the branch `openspec/improve-run-feedback`. These facts shape the approach:

- `checkVerdict()` in `roles.ts` returns a list of problem texts. `ask()` sends them back to the arbiter and fails after three wrong answers.
- The three rules are in `checkVerdict()`. All other rules there protect the data of the run or another decision of the user.
- A failed test command goes back to the implementer in the step `test`. Thus the `testResults` that reach the arbiter are never failed ones.
- `phaseStep()` turns an error into a question and puts the state of the documents into each question (`stamp`).
- `ask-user` saves the answer first, and then checks it. The other explicit choice of the user, `--decision`, works in the same way.
- A finding that comes back after a fix already stops the run (`ordered`).
- `reviewStep` is the only place that stores a new review.

## Goals / Non-Goals

**Goals:**
- One list defines the rules that the user can override. A later rule needs one entry and its check.
- Without an override, each verdict gets the same result as today.

**Non-Goals:**
- An override in the settings, before a run starts.
- An override of the rules for the implementer or the reviewer.
- An override of the round limit. An answer already opens new rounds.
- An override for a check that the reviewer cannot do. `--decision` covers it.
- The route `amend` for a CRITICAL finding. A spec of `improve-run-feedback` forbids it.

## Decisions

### D1: Named rules in the schema

`schemas.ts` gets the enum `OverrideRule` with `fix-suggestion`, `commit-failed-check` and `defer-critical`.

Alternative: one switch that turns off all rules. A verdict could then have no gap entry or an unknown finding, and the commit step would fail or lose data.

### D2: `brokenRules()` finds what an override can permit

`roles.ts` gets `brokenRules(verdict, input)`. It returns `{ rule, target, problem }` for each violation of the three rules. `target` is a finding ID, or the command of a failed check. The three checks move there from `checkVerdict()`.

`DecideInput` gets `overrides`, a list of `{ rule, targets, answer }`. `checkVerdict()` adds the problem of each broken rule that no override covers. The rule and the target must both match.

The check of `testResults` stays in `checkVerdict()`, so no override can permit a failed test command.

### D3: The review gives the possible overrides

`possibleOverrides(review)` returns the rules with their targets:

| Rule | Targets |
| --- | --- |
| `fix-suggestion` | Each SUGGESTION, if the review has one |
| `commit-failed-check` | Each check of the review with the result `fail` |
| `defer-critical` | Each CRITICAL finding |

`stamp` in `phaseStep()` calls it for each question with `next: 'decide'`. It stores the list in the new optional field `question.overrides` and adds it to the text. This one place covers a question of the arbiter, a returned finding, the round limit, a wrong document and three wrong verdicts.

A `fix-suggestion` entry can appear although another finding already permits the fix round. This does no harm, because the report lists only the overrides that a verdict needed.

### D4: The answer has a separate field

The resume schema gets `overrides: z.array(OverrideRule).optional()`, so Studio shows a field. `cli.ts` accepts `--override <rule>`, also more than once, and shows the usage for an unknown name. `answerRun()` passes the list.

`ask-user` saves the answer with its overrides, and then refuses an override that `question.overrides` does not have. It uses `refuse()`, so a later answer removes the message. The empty-text rule stays as it is.

Alternative: find the override in the text. The user could then lift a rule by accident, and the README already says that the workflow never reads a decision out of a text.

### D5: The batch keeps the overrides until the next review

`BatchState` gets `overrides`, with the default `[]`. `ask-user` adds an entry with the rule, the targets of the question and the answer ID. `addAnswers()` returns the saved records, so the ID comes from there.

`reviewStep` clears the list when it stores a review. This also covers a changed document, because `ask-user` then goes to the review. The arbiter can stop more than once on one review, and the list stays.

Alternative: keep an override for the whole batch. A later review could then commit a different failed check without a question.

### D6: The arbiter gets the overrides in its message

`decide()` adds each override with its targets and the text of the user. The system prompt says that an override replaces the rule for the named targets, that the text of the user says what to do, and that all other rules stay. The three rules in the prompt get the words "unless the user overrides it".

If the user answers without an override but asks for one in the text, the arbiter stops and tells the user to give the override explicitly.

### D7: The record holds the overrides that a verdict needed

After an accepted verdict, `decideStep` calls `brokenRules()` again. Each result had an override, so it goes with its answer ID into the new field `overridden` of the batch. The list grows over the rounds. `BatchRecord` gets `overridden`, and `AnswerRecord` gets `overrides`. Both have the default `[]`, so old records parse.

`renderReport()` writes the section "Overridden rules" from `overridden` and the answers.

### D8: The final review gets the excused checks

`ReviewInput` gets `excusedFailures`: the entries of `overridden` with the rule `commit-failed-check`, with the text of the user. Only the final review gets them, in the same way as `skipped`. The message says that each one is decided, and that the reviewer does not try it and does not report it.

## Risks / Trade-offs

- [The user commits a defect with `defer-critical` or `commit-failed-check`] → This is the purpose of the override. The question names the targets, and the report lists each use.
- [The arbiter ignores the override] → It can stop again, and the override still applies to the next verdict. No test covers this, because the tests use no model.
- [An override covers all targets of a rule, but the user wants one] → The text of the user names it, and the record shows each target that the verdict used.
- [The question becomes longer] → The list has only rules with a target.

## Migration Plan

1. Merge and archive `improve-run-feedback`.
2. Implement this change. A run that waits from before this change has no `question.overrides`, so it refuses an override. After an answer without an override, the next question has the list.
3. To go back, first finish each waiting run. The earlier version ignores the new fields of the records.
