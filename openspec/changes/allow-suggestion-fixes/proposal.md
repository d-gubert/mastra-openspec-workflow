# Proposal

## Why

A review with one SUGGESTION and one failed check blocks the run. The workflow rejects `commit` because a check fails, and it rejects `fix` because a SUGGESTION alone does not start a fix round. No answer of the user can continue the run.

This occurred twice in `improve-run-feedback`: with the finding `11-1` in section 11, and with `final-4` in the final review. These were the only reviews of that run with SUGGESTION findings alone. The user made both fixes outside the run, and no agent reviewed them in the round that found them.

The premises of this change:

- The severity of a finding does not show if the batch needs the fix. A failed check can depend on a SUGGESTION.
- The arbiter already decides the route of each finding. The code must not reject a fix that is necessary or that the user wants.
- The answer of the user is already on record in `answers.json`. A second way to give an instruction is not necessary.

## What Changes

- The workflow accepts the verdict `fix` when each finding with the route `fix` is a SUGGESTION.
- The arbiter gives a SUGGESTION the route `fix` in these cases:
  - A failed check depends on the finding. The arbiter does not ask the user first.
  - The user asks for the fix in an answer.
  - Another finding, not a SUGGESTION, needs a fix in the same verdict. This is the rule of today.
- In all other cases, `gap` stays the default for a SUGGESTION, and `task` and `project` keep their conditions.
- The round limit and the stop for a finding that comes back after a fix also apply to these fix rounds.

### Out of scope

- A commit while a check fails. If the user wants to accept a failed check, a later change can extend `--decision` to failed checks. No run needed this yet.
- The routes `gap`, `task` and `project` for a CRITICAL finding. No run needed this yet.
- A new option on the command line, a new field in Studio or a new report section.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-decisions`: a new requirement says when a SUGGESTION can start a fix round.

## Impact

- **Code**: `checkVerdict()`, the prompt of the arbiter and the message to the arbiter in `src/roles.ts`. The message lists all questions and answers of the batch, so a request for a fix also reaches the arbiter after a new review.
- **Tests**: tests for the verdict, the loop, the prompt and the message. No test uses a model.
- **Documents**: the section "Routes of a finding" in `README.md`.
- **Data and dependencies**: no change. Waiting runs and old records stay valid.
- **Cost**: the arbiter can start a fix round that was not possible before. The default `gap` and the round limit keep this small. The message to the arbiter gets longer by the answers of the batch.
- **Other changes**: this change is an alternative to `override-workflow-rules`. Implement only one of them.
