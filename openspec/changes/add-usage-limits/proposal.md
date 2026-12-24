# Proposal

## Why

A run uses the same Claude account as the user, and nothing limits how much of the account it takes. One run used most of a 5-hour window (see `docs/known-problems.md`), so the user had no usage left for other work.

## What Changes

- A new optional setting `usageLimits` sets a ceiling in percent for the 5-hour window and for the weekly window: `{ "fiveHour": 80, "sevenDay": 60 }`.
- A ceiling applies to the usage of the whole account, whoever caused it. With `fiveHour: 80`, the run leaves 20% of the window free.
- The workflow reads the usage before each agent turn. At a ceiling, the run waits and starts no agent. It does not interrupt a turn.
- The run continues automatically after the window resets.
- The user can continue the run earlier: with the Resume button in Studio, or with the new command `continue <run-id>`.
- After such a stop, the command line stays open until the run continues and ends, or until it needs an answer.
- Without `usageLimits`, the workflow works as before.

## Capabilities

### New Capabilities

- `usage-limits`: the ceilings for the usage of the Claude account, when the workflow checks them, and how a stopped run continues.

### Modified Capabilities

None.

## Impact

- **Order**: implement this change after `improve-run-feedback` is merged and archived. Both change `workflow.ts`, `run.ts`, `schemas.ts` and `cli.ts`. The order with `agent-profiles` is free, and design D8 says what the second one must do.
- **Code**: new modules `src/usage.ts` and `src/resume.ts`, and `workflow.ts`, `run.ts`, `cli.ts`, `schemas.ts` and `mastra/index.ts`.
- **Dependencies**: no new package. The change uses an experimental function of the Claude Agent SDK and the scheduler of Mastra.
- **Data**: `RunState` gets optional fields, and `answers.json` gets a new kind of question. `mastra.db` holds the planned continuations. Waiting runs and old records stay valid.
- **Documents**: `README.md` and `settings.example.json`.
