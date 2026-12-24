# Tasks

Do not implement this change together with `override-workflow-rules`. No check in this list sends a prompt to a model.

## 1. Verdict

- [ ] 1.1 Remove the rule "a SUGGESTION alone does not start a fix round" from `checkVerdict()` in `src/roles.ts` (design D1); verify in `src/answer-rules.test.ts` that the verdict `fix` for a SUGGESTION alone has no problem, with and without a failed check, and that `commit` with the failed check and a missing entry in "fixes" still have one
- [ ] 1.2 Add loop tests for a SUGGESTION alone, with a scripted arbiter that passes each verdict through `checkVerdict()` (design D4); verify that a fix round starts, passes its review and commits, for a section and for the final review with a failed check, and that the run stops with the finding ID when the finding comes back and at the round limit

## 2. Arbiter

- [ ] 2.1 Write the three reasons for `fix` in the SUGGESTION line of `ARBITER`, and keep `gap`, `task` and `project` as they are (design D2); verify with a test that reads the system prompt from `optionsFor('arbiter')` and finds the default, each reason, and the instruction not to ask the user first about a failed check
- [ ] 2.2 Move the text of the message from `decide()` to an exported `decideMessage()`, and add the questions and answers of the batch with one helper that `reviewMessage()` also uses (design D3); verify with message tests that an earlier answer is in the text, that the current answer is at the end, and that a batch without answers has no such list
- [ ] 2.3 Add a loop test in which the user answers "fix 1-1" and changes a document in the same wait (design D3); verify that the review runs again, and that `decideMessage()` for the next verdict has the text of the user
- [ ] 2.4 Describe in the section "Routes of a finding" of `README.md` when a SUGGESTION gets the route `fix`, and that the user can ask for it in an answer; verify that the text names the same three reasons as the spec

## 3. Integration

- [ ] 3.1 Repeat the case of section 11 of `improve-run-feedback` as a loop test with scripted agents: one SUGGESTION, one failed check, and an arbiter that stops with a question; verify that the answer "fix 1-1" alone leads to a fix round, a passing review and a commit
- [ ] 3.2 Run `npm run typecheck` and `npm test`; verify that each one exits with 0
