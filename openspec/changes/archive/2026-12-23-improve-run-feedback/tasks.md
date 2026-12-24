# Tasks

## 1. Probe

- [x] 1.1 Write `src/checks/environment.ts` with a real agent for the three facts of design D1: the hook callback, the shell and `TMPDIR`; verify that the script exits with 0 and prints one line for each fact. If the hook does not run with `disableAllHooks: true`, stop and ask the user
- [x] 1.2 Write the results of the probe into the section "Context" of `design.md`; verify that the section names the tested SDK version and no fact there is still untested

## 2. Environment of the agents and the commands

- [x] 2.1 Add `cleanEnv()` and use it in `git`, `runCommand` and `agentEnv` (design D2); verify with a test that sets `NODE_ENV`, `PORT` and `ANTHROPIC_API_KEY`, and reads the environment of a command and the result of `agentEnv`
- [x] 2.2 Run the commands and the shell of the agents in `/bin/bash`, and name version 3.2 in the prompts (design D3); verify with a test command that uses `[[x]]`, and with `src/checks/environment.ts`
- [x] 2.3 Give each implementer session and each reviewer session its temporary folder, and remove the folders after the commit (design D4); verify with tests for two different paths, the same path after an answer, a new folder after a removal, and no folder after the commit
- [x] 2.4 Describe the variables, the shell and the temporary folders in `README.md`; verify that each statement matches a test of this section

## 3. Delete guard

- [x] 3.1 Write `checkDelete` in `src/delete-guard.ts` (design D5); verify with a table test that covers each guard scenario of the spec `agent-environment`, and also `cd`, `bash -c`, `find -exec rm`, `git clean`, `xargs rm` and quoted text that holds `rm`
- [x] 3.2 Connect the guard to the implementer and the reviewer as a `PreToolUse` hook that denies on an error; verify with a test that calls the callback, also with a guard that throws
- [x] 3.3 Extend `src/checks/permissions.ts` with deletes in the temporary folder, in the worktree and in a foreign folder, for both roles; verify that the script passes with real agents
- [x] 3.4 Describe the permitted folders and the limits of the guard in `README.md`; verify that it names scripts as a limit

## 4. Validation

- [x] 4.1 Add the step `validate` before `prepare` and remove the call in `prepare` (design D6); verify with tests for an invalid change and an unknown change that both end as failed, without a worktree, a branch or a folder `runs`
- [x] 4.2 Validate again in `ask-user` when the documents changed; verify with a test that breaks a spec during a wait, gets the question again, corrects the spec and continues
- [x] 4.3 Update the section "The loop" in `README.md`; verify that it names the three validations

## 5. Questions and answers

- [x] 5.1 Add `kind`, `folder` and `documents` to the question in `RunState`, and write `answers.json` in `ask-user` (design D13); verify with tests for an answer in a batch, two questions in one batch, a checkpoint, a refused answer and a changed document
- [x] 5.2 Give the reviewer the answers of the batch in each round; verify with a test that reads the review input of round 2 after an answer in round 1
- [x] 5.3 Describe `answers.json` in `README.md` and in the usage text of the command line, with the warning about secrets; verify that `npm run workflow` without arguments prints the warning

## 6. Gaps for the agents

- [x] 6.1 Add `parseGaps()` beside `renderGap`; verify with a test that reads back rendered gaps and a file that a user edited
- [x] 6.2 Extend the pick with the selected gaps and save them in `batch.json` (design D7); verify with tests for a valid selection, an unknown ID and a change without `gaps.md`
- [x] 6.3 Put the gap texts into the work order and the review request, and all gaps into the final review; verify with a loop test that reads the inputs of both agents in rounds 1 and 2 and in the final review
- [x] 6.4 Add the rules about gaps and the "Look again" condition to the prompts; verify with `src/checks/3.4-batch.ts` that a real arbiter selects the relevant one of two gaps, and with `src/checks/3.2-reviewer.ts` that a true condition gives a finding

## 7. Differences

- [x] 7.1 Give each difference an ID and keep it in `BatchState` and `BatchRecord` with a default (design D8); verify with a test for the numbers across two batches and a test that parses an old `approved.json`
- [x] 7.2 Add `differences` to `Review` and `contradicts` to `Finding`, with the rules in `checkReview` (design D8 and D9); verify with tests for a missing state, `raised` or `deferred` without a finding, a raised finding with an empty `contradicts`, a deferred contradiction, and `deferred` in the final review
- [x] 7.3 Let the arbiter accept a deferral with the route `move`, and change the state to `raised` for any other route (design D8); verify with tests for a valid later task, a wrong task and another route
- [x] 7.4 Give a deferred difference to the batch of its linked task, and the ones that are still deferred to the final review; verify with a loop test for each, and with a test that a second deferral goes back
- [x] 7.5 Clear the states of a batch after a change of the documents; verify with a loop test
- [x] 7.6 Update the prompts of the three roles; verify with `src/checks/3.2-reviewer.ts` that a real reviewer raises a contradiction of a task text and accepts a harmless difference, and with `src/checks/3.3-verdict.ts` that a real arbiter links a deferral to the right later task
- [x] 7.7 Add the section "Accepted differences" to the report; verify with a format test for a row and for "None."

## 8. Skipped checks

- [x] 8.1 Ask one question for each unverified check, and add `decision` to the resume data, to `answers.json` and to the command line as `--decision` (design D10); verify with tests for each decision, a decision without a reason, a text without a decision, and two checks without an agent between them
- [x] 8.2 Add the result `skipped` with its finding and its answer to the checks of the review; verify with tests for `waive` without a finding, `gap` with a finding, no answer, and an answer with `run`
- [x] 8.3 Permit only the route that the user chose for the finding of a skipped check, and let the verdict `commit` pass; verify with tests for `gap`, `project`, a different route and `waive`
- [x] 8.4 Update the prompts of the reviewer and the arbiter; verify with a new case in `src/checks/3.3-verdict.ts` that a real arbiter gives the route that the user chose
- [x] 8.5 Give the skipped checks of all batches to the final review, and add the section "Skipped checks" to the report; verify with a loop test from the unverified check to the report
- [x] 8.6 Describe the four decisions and `--decision` in `README.md` and in the usage text; verify that `npm run workflow` without arguments names them

## 9. Wrong documents

- [x] 9.1 Add the route `amend` and `amendments` to the verdict, with the rules in `checkVerdict` (design D11); verify with tests for a valid amendment, a finding with amendments of both documents, a missing amendment for one of them, no evidence, an old statement that is not in the document, a CRITICAL finding, and a finding that contradicts a spec and the design
- [x] 9.2 Add the amendments to "Corrections" in `design.md` at the commit; verify with tests for a first correction, a second one, a change without `design.md`, and a failed commit that restores the file
- [x] 9.3 Add `documentStop` to the verdict and copy it into the answer record (design D12); verify with a loop test in which the user corrects the spec and the review runs again
- [x] 9.4 Update the prompts of the three roles; verify with new cases in `src/checks/3.3-verdict.ts` that a real arbiter amends a wrong task text, orders a fix for wrong code, and stops for a wrong spec
- [x] 9.5 Add the section "Document changes" to the report; verify with format tests for an amendment, a stop with a change, a stop without a change, an edit without such a stop, and "None."
- [x] 9.6 Describe the states, the deferrals, `amend` and the new report sections in `README.md`; verify that each route of the schema has an entry

## 10. Commit message

- [x] 10.1 Pass `codeChanged` to the arbiter and check `codeCommit` against it (design D14); verify with tests for a batch without a change, a message without a change, and a change without a message

## 11. Integration

- [x] 11.1 Run `npm test`, `npm run typecheck` and all scripts in `src/checks` that need no private store; verify that each one exits with 0
- [x] 11.2 Run `src/checks/5.1-sample-run.ts` with real agents, started with `NODE_ENV=production` and `PORT=4111`; verify that the run ends as done, the report has the three new sections, and no temporary folder of the run is left
