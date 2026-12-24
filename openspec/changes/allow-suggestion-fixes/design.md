# Design

## Context

See proposal.md for the motivation. These facts shape the approach:

- One line of `checkVerdict()` in `src/roles.ts` rejects a fix round when each finding to fix is a SUGGESTION. No other code reads the severity SUGGESTION.
- `ARBITER` in the same file has the same rule as text: "Fix only if another finding, not a SUGGESTION, needs a fix in this verdict."
- `decideStep` applies the round limit and the stop for a finding that comes back (`ordered`). Neither reads the severity.
- The arbiter gets an answer only when the question leads directly to `decide`. If the user also changes a document, the run goes back to the review, and only the reviewer gets the text.
- `DecideInput.answers` already holds all answers of the batch. The code uses them only for skipped checks.
- `checkReview()` demands a finding when a check fails. It does not demand that the finding explains the check.
- The scripted arbiter of the loop tests does not call `checkVerdict()`.

## Goals / Non-Goals

**Goals:**
- The code protects the data of the run. The arbiter alone judges if a SUGGESTION needs a fix.
- A request of the user for a fix reaches the arbiter, also after a new review.

**Non-Goals:**
- Proof in code that a failed check depends on a finding.
- A change to the loop in `src/workflow.ts`.
- A change to the review or to the severity that the reviewer gives.

## Decisions

### D1: Remove the rule from `checkVerdict()`

The line for "a SUGGESTION alone does not start a fix round" goes away, with no replacement. All other checks stay. Thus `commit` still fails while a check fails, and "fixes" must still cover each finding with the route `fix`.

Alternatives:
- Accept the fix only if a check fails or the batch has an answer. The code cannot know if the check depends on the finding, or if the answer asks for the fix. The condition would look like a guarantee and give none.
- A named override, as in `override-workflow-rules`. It needs a new option, new fields and a report section, and the user must act each time.

### D2: The prompt holds the three reasons

The line for SUGGESTION in `ARBITER` keeps `gap` as the default, and `task` and `project` with their conditions. It names the three reasons for `fix` from the spec. It also says:

- For a failed check, decide on the basis of the review: the check can pass only after the fix. Do not ask the user first.
- A request of the user counts only if it names the finding or clearly describes it.

If the review does not show the cause of the failed check, the existing rule for `stop` applies.

Alternative: ask the reviewer to use WARNING for a finding that breaks a check. The severity would then depend on the state of a check, and a wrong severity would block the run again.

### D3: The arbiter gets all answers of the batch

The message to the arbiter lists the questions and the answers of the batch from `DecideInput.answers`. It uses the same format as the message to the reviewer, so one helper makes both. The message still ends with the current answer and the request for a new verdict.

Without this list, "fix 11-1" gets lost when the user changes a document in the same wait. No new data is necessary.

Alternative: keep the answer in the run state until the next verdict. This changes the loop, and the reviewer and the arbiter would need separate copies.

### D4: Tests without a model

- **Verdict**: `src/answer-rules.test.ts` expects no problem for a SUGGESTION alone with the route `fix`, with and without a failed check. It still expects a problem for `commit` with the failed check, and for a missing entry in "fixes".
- **Loop**: the scripted arbiter passes its verdict through `checkVerdict()` in the new tests. They cover a section, the final review, a finding that comes back and the round limit.
- **Prompt**: a test reads the system prompt from `optionsFor('arbiter')` and looks for the three reasons and the default.
- **Message**: the text for the arbiter moves from `decide()` to an exported `decideMessage()`, like `reviewMessage()`. A test looks for an earlier answer in it.

No test shows which route a real arbiter selects.

## Risks / Trade-offs

- [The arbiter starts fix rounds for SUGGESTION findings without a reason] → The prompt keeps `gap` as the default. The round limit stops the batch, and each verdict is on record with its reasons.
- [The arbiter links a failed check to the wrong SUGGESTION] → The next review runs the check again. If the finding comes back with the route `fix`, the run stops with a question.
- [An old answer asks for a fix that is done] → The reviewer does not report a fixed finding, and a verdict can only have findings of the current review.
- [The longer message costs tokens] → A batch has few answers, and the reviewer already gets the same list.

## Migration Plan

No data changes. A waiting run uses the new rules at its next verdict, because each call sends the current system prompt. To roll back, revert the commit.

Do not implement `override-workflow-rules` as well. Its rule `fix-suggestion` has no purpose after this change.
