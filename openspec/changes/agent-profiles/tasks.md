# Tasks

Start only after `improve-run-feedback` is merged and archived.

## 1. Profiles of the agents

- [ ] 1.1 Write `src/profiles.ts` with the schema, `profileOf`, `configDir`, `applyProfile` and `overrideProfiles` (design D1, D2); verify with a table test for `main`, `~/`, an absolute path, a relative path, the path of `~/.claude`, an unknown role, and a role with and without a default
- [ ] 1.2 Add `profiles` to `Settings` and give each role the environment of its profile in `agentEnv` and `optionsFor` (design D2); verify with a test that sets `CLAUDE_CONFIG_DIR` in the process and reads the environment of all three roles for mixed profiles and for no selection
- [ ] 1.3 Find the session in the profile of the role in `ask` (design D3); verify with a test that has a session file in one of two folders, resumes with the first profile and starts a new session with the second one, and that reads the log line
- [ ] 1.4 Describe `profiles` in `README.md` and add it to `settings.example.json`, with the meaning of `main` and the effect of personal rules; verify that a test parses the example with `Settings`

## 2. Check of the profiles

- [ ] 2.1 Write `checkProfiles` (design D4); verify with tests that use a fake `claude` in `PATH`: a missing folder, no sign-in, a missing skill for each role, an unused default, and an error text without the email address of the fake output
- [ ] 2.2 Call the check in `prepare` before the worktree opens; verify with a loop test that a failed check ends the run as failed, without a worktree or a branch
- [ ] 2.3 Describe the check in the section "Before you start" of `README.md`; verify that it names the sign-in command for a second profile and that this command works

## 3. Command line

- [ ] 3.1 Parse `--profile` for `start` and combine it with the settings (design D5); verify with tests for one role, all roles, both forms in both orders, an unknown role, a repeated role and a missing value
- [ ] 3.2 Add the option to the usage text and to `README.md`; verify that `npm run workflow` without arguments prints it

## 4. Waiting runs and records

- [ ] 4.1 Write the profiles to `batch.json` at the pick (design D7); verify with a loop test for mixed profiles and for no selection
- [ ] 4.2 Accept `profiles` in the resume data of `ask-user`, and `--profile` for `answer` (design D6); verify with loop tests for a changed role inside a batch, a later answer without a selection, a selection for a run without one, a refused profile, and the updated `batch.json`
- [ ] 4.3 Describe the change of a profile during a wait in `README.md`, with the loss of the session context inside a section; verify that each statement matches a test of this section

## 5. Integration

- [ ] 5.1 Test two roles with different profiles and two messages for each role, with a replaced SDK agent and throwaway configuration folders; verify that each message gets the configuration folder of its profile, and that the second message resumes the session file in that folder
- [ ] 5.2 Run `npm test` and `npm run typecheck`, with a loop test for mixed profiles; verify that each one exits with 0 and that the run of the test ends as done
