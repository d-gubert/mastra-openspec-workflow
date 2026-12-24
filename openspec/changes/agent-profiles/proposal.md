# Proposal

## Why

All agents of a run use the Claude profile of the process that starts the workflow. The user has two profiles with separate sign-ins and usage limits, and cannot choose one for a run or for a role. The user also cannot move a waiting run to the other profile on purpose.

## What Changes

- A new optional setting `profiles` names the Claude profile of each role: `arbiter`, `implementer` and `reviewer`. An entry `default` applies to each role without its own entry.
- One run can mix profiles.
- `start` and `answer` get the option `--profile`. It overrides the settings for all roles or for one role.
- An answer in Studio can also change the profiles.
- The workflow checks the folder, the sign-in and the necessary skill of each named profile before an agent uses it.
- The workflow looks for an agent session in the profile of its role.
- `batch.json` records the profiles of the batch.
- Without `profiles` and `--profile`, the workflow works as before.

## Capabilities

### New Capabilities

- `agent-profiles`: how the user selects the Claude profile of each role, when a selection applies, what the workflow checks, and what happens to the sessions.

### Modified Capabilities

- `agent-environment`: the requirement "Clean environment" lets the selected profile decide the variable that names the Claude configuration folder. The change `improve-run-feedback` adds this capability.

## Impact

- **Order**: implement this change after the branch of `improve-run-feedback` is merged and that change is archived. Both change `agents.ts`, `roles.ts`, `workflow.ts` and `cli.ts`.
- **Code**: a new module `src/profiles.ts`, and `agents.ts`, `roles.ts`, `workflow.ts`, `run.ts` and `cli.ts`.
- **Tests**: new tests for the profiles, the scripted loop tests, and a test of `ask` with a replaced SDK agent. No test uses a model.
- **Documents**: `README.md` and `settings.example.json`.
- **Data**: `RunState` and `batch.json` get optional fields. Waiting runs and old records stay valid.
- **Dependencies**: none.

## Out of Scope

- An automatic change of the profile at a usage limit.
- A copy of a session from one profile to another.
- A different model for each role.
- API keys. The agents still use only a Claude sign-in.
