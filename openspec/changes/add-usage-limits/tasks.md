# Tasks

Start only after `improve-run-feedback` is merged and archived.

## 1. Usage of the account

- [ ] 1.1 Add `usageLimits` to `Settings` (design D1); verify with a table test for 1, 100, 0, 101, 50.5, one key, no key and an unknown key
- [ ] 1.2 Write `readUsage` in `src/usage.ts` and add it to `agents` (design D2); verify the conversion with tests for two windows, one `null` window, no window, a missing percentage and `rate_limits_available: false`
- [ ] 1.3 Write `src/testing/usage.ts`, which calls `readUsage` with the real account and sends no prompt; verify that it exits with 0, prints both windows and creates no session file
- [ ] 1.4 Read the usage in `prepare` before the worktree opens (design D3); verify with loop tests that a failure ends the run without a worktree or a branch, and that a run without ceilings never calls `readUsage`

## 2. Stop at a ceiling

- [ ] 2.1 Add the question kind `usage-limit`, the fields `resumeAt` and `ignore` of the question, and `usageIgnored` of the run state (design D4); verify that a stored state and an `answers.json` from before this change still parse
- [ ] 2.2 Write `usageStop` and call it before the agent in `pick`, `implement`, `review` and `decide` (design D3); verify with loop tests for a stop in each phase, 79% and 80% with the ceiling 80, a window without a ceiling, both windows, an unknown reset time, a failed reading, and a final review that skips the check in `pick`
- [ ] 2.3 Write the text of the question with each window, its usage, its ceiling, the local times and the command to continue; verify with a test of the text for one window, two windows and a failed reading
- [ ] 2.4 Describe `usageLimits` in `README.md` and add it to `settings.example.json`: the account and not the run, the check before a turn only, and a reserve for long turns; verify that a test parses the example with `Settings`

## 3. Continue early

- [ ] 3.1 Accept an empty answer for `usage-limit` in `ask-user`, give `answer` a default, and copy `ignore` to `usageIgnored` (design D4, D6); verify with loop tests for an early continuation, a later turn in the same window, a stop after the reset, a stop at the other window, one hour without a reading, a kept earlier answer, and an empty answer to another question
- [ ] 3.2 Add `kind` and `resumeAt` to the suspend payload and the command `continue <run-id>` to `cli.ts` (design D6); verify with tests that it continues a stop at a ceiling, and that it refuses another question, shows it and writes no record
- [ ] 3.3 Describe both ways to continue in `README.md`; verify in Studio, with a throwaway `OPENSPEC_WORKFLOW_DATA` and scripted agents, that the Resume button works with an empty form

## 4. Continue automatically

- [ ] 4.1 Write the workflow `resume-run` in `src/resume.ts` and register it (design D5); verify with tests for a matching run, a run with another `resumeAt`, a run that does not wait, and an unknown run
- [ ] 4.2 Create the schedule before the suspend, delete it at each resume, and remove `resumeAt` in `refuse()` (design D5); verify with loop tests with a short wait for a continuation after the reset, a second stop, an early continuation that leaves no schedule, an invalid document at the planned time, and a schedule that cannot be created
- [ ] 4.3 Turn off the restart of crashed runs for the command line (design D7); verify with a test that the setting is `off` for `cli.ts` and unchanged for Studio
- [ ] 4.4 Let `cli.ts` start the scheduler and follow the run after a stop at a ceiling (design D7); verify with tests in child processes for exit code 0 after a continuation, exit code 2 after a later question, and a run that another process continues
- [ ] 4.5 Describe the automatic continuation in `README.md`: which process must be open, what Ctrl-C does, and the exit codes; verify that each statement matches a test of this section

## 5. Integration

- [ ] 5.1 Test two processes on one throwaway database with scripted agents: both run at the planned time, and then one starts only after it; verify that the run continues exactly once in both cases
- [ ] 5.2 Run `npm run typecheck`, `npm test` and `src/testing/usage.ts`; verify that each one exits with 0
- [ ] 5.3 Test a run of the sample change with scripted agents, `fiveHour: 1` and a reading above it, and continue it with `continue`; verify that no agent starts before the command and that the arbiter starts after it
