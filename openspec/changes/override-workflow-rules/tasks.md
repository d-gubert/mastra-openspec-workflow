# Tasks

Start only after `improve-run-feedback` is merged and archived.

## 1. Rules

- [ ] 1.1 Add `OverrideRule` to `schemas.ts`, and move the three rules from `checkVerdict` to `brokenRules` in `roles.ts` (design D1, D2); verify that the existing verdict tests pass without a change of their expectations
- [ ] 1.2 Add `overrides` to `DecideInput`, and let `checkVerdict` accept a broken rule only if the rule and the target match (design D2); verify with a table test for each rule with its override, with another override, with another target, a missing gap entry, a CRITICAL finding with the route `amend`, and a failed entry in `testResults`
- [ ] 1.3 Write `possibleOverrides` (design D3); verify with tests for a SUGGESTION with a failed check, a CRITICAL finding, and a review with only a WARNING

## 2. Question and answer

- [ ] 2.1 Add the list to each question that goes back to the arbiter (design D3); verify with loop tests for a stop of the arbiter, a returned finding, the round limit, three wrong verdicts, and a checkpoint without a list
- [ ] 2.2 Add `overrides` to the resume schema, to `AnswerRecord` and to the batch, and return the saved records from `addAnswers` (design D4, D5); verify with loop tests for a fix of a SUGGESTION alone, a commit with a failed check, a CRITICAL gap, two overrides in one answer, a text without an override, an empty text, an override that the question does not list, and an old `answers.json` and run state
- [ ] 2.3 Clear the overrides when a new review starts (design D5); verify with loop tests for a second question on the same review, a second SUGGESTION after the fix round, and a changed document
- [ ] 2.4 Add `--override` to `cli.ts` and `run.ts`; verify with tests for one value, two values, a combination with a text that starts with a dash, and an unknown name
- [ ] 2.5 Describe the three rules, `--override` and the life of an override in `README.md` and in the usage text; verify that a test finds each name of `OverrideRule` in both

## 3. Arbiter

- [ ] 3.1 Add the overrides to the message and update the prompt of the arbiter (design D6); verify with a message test for the rule, the targets and the text of the user
- [ ] 3.2 Test `decide` with a replaced SDK agent and the text "fix it" for a SUGGESTION alone; verify that the verdict `fix` passes with the override `fix-suggestion`, and that it goes back to the arbiter without the override

## 4. Records

- [ ] 4.1 Save the overrides that a verdict needed in `overridden` of the batch and of `approved.json` (design D7); verify with loop tests for a used override, an unused one, one from an earlier round, and an old `approved.json`
- [ ] 4.2 Add the section "Overridden rules" to the report and describe it in `README.md`; verify with format tests for each rule and for "None."
- [ ] 4.3 Give the excused checks to the final review and update the prompt of the reviewer (design D8); verify with a loop test from the override to the message of the final review, and with a test that a review of a section does not get them

## 5. Integration

- [ ] 5.1 Repeat the case of section 11 of `improve-run-feedback` as a loop test with scripted agents: one SUGGESTION, one failed check and an arbiter that stops; verify that the answer with `--override fix-suggestion` leads to a fix round, a passing review and a commit
- [ ] 5.2 Run `npm run typecheck` and `npm test`; verify that each one exits with 0
