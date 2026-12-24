# Proposal

## Why

The first full run lost information between sections and gave its agents an unsafe environment. A known problem in section 3 came back only in the final review, a skipped check got the result `pass`, and an agent deleted files that it did not create.

## What Changes

- The arbiter selects the documented gaps that matter for a batch. The implementer and the reviewer get them. The final review gets all gaps of the change.
- Each difference that the implementer reports gets an ID, and the reviewer gives it a state: `raised`, `accepted` or `deferred`. The arbiter accepts a deferral only when it names the later task that brings the missing work. The review of that task decides on the difference.
- Each contradiction of the spec, the proposal, the design or a task text becomes a finding, so the arbiter decides on it.
- A new route `amend` lets the arbiter correct the design, a task text or both for one finding. The workflow adds the corrections to `design.md`.
- A wrong spec or a wrong proposal stops the run with a question for the user.
- Each question of a run and the answer of the user go into the run records.
- For each check that the reviewer cannot do, the user decides `waive`, `gap`, `project` or `run`, and can add a reason. A check that the user excuses gets the result `skipped`.
- The run report shows the document changes, the accepted differences and the skipped checks.
- The agents and the commands run without `NODE_ENV`, `PORT` and the variables of the Claude sign-in.
- The shell of the agents and of the commands is `bash`.
- The implementer session and the reviewer session each get a temporary folder. A guard stops delete commands outside the permitted folders.
- `codeCommit` is empty when the code did not change.
- A first step validates the change before the prepare step. A failure ends the run.

## Capabilities

### New Capabilities

- `change-validation`: when the workflow validates the OpenSpec change, and what a failure does.
- `gap-context`: which documented gaps the agents of a batch get, and how they use them.
- `review-decisions`: the states of reported differences, skipped checks, the route `amend`, stops for a wrong document, and the commit message.
- `run-records`: what the workflow saves about questions, answers and decisions, and what the run report shows.
- `agent-environment`: the variables, the shell, the temporary folders and the delete limits of the agents and the commands.

### Modified Capabilities

None. The project has no specs yet.

## Impact

- **Code**: `workflow.ts`, `roles.ts`, `schemas.ts`, `runs.ts`, `templates.ts`, `agents.ts`, `run.ts`, `cli.ts` and `repo.ts`, plus a new module for the delete guard.
- **Tests**: the scripted loop tests, the format tests, the JSON fixtures and the scripts in `src/checks`.
- **Documents**: `README.md`. Answers go into the store repository, so a user must not write a secret in an answer.
- **Data**: `approved.json` gets new fields. Records of earlier runs stay valid. A run that waits for an answer must finish before the update.
- **Dependencies**: none.

## Out of Scope

- Gaps of other changes in the store.
- An operating system sandbox for the agents.
- A route that closes a documented gap or removes it from `gaps.md`.
