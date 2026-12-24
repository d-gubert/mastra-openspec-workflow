# Design

## Context

See proposal.md for the motivation. This design uses the code of the branch `openspec/improve-run-feedback`.

Facts from the code:
- Each agent turn starts in one of four steps: `pick`, `implement`, `review` and `decide`. `pick` calls no agent for the final review.
- Only the step `ask-user` suspends a run. It releases the lock of the worktree first. On an answer, it saves the answer, validates changed documents and takes the lock again.
- `ask-user` asks again if the answer is empty, except for an unverified check.
- The command line exits with 2 when a run waits.

Facts from tests with the installed versions (Agent SDK 0.3.356, Mastra core 1.91.0, LibSQL):
- `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` works on a query that sends no prompt. It took 1.1 seconds and cost nothing. It returned the percentage and the reset time of both windows.
- `mastra.schedules.create({ workflowId, runAt, inputData })` saves a one-time start of a workflow in the database. A workflow that starts this way can resume a suspended run.
- A process that starts after `runAt` still executes the schedule. With two processes on one database, only one executes it. Mastra then deletes the row.
- Mastra adds a prefix to the ID of a schedule, so a delete needs the ID that `list()` returns.
- A second resume of the same run in one process fails with "This workflow run was not suspended".
- `startWorkers()` runs the scheduler, with a tick each 10 seconds. It also restarts crashed runs, unless `recovery.workflows` is `'off'`. `startWorkers('scheduler')` fails, because that worker does not exist at that time.

## Goals / Non-Goals

**Goals:**
- One module knows the experimental function.
- One path continues a run, for the user and for the schedule.

**Non-Goals:**
- A budget for one run. The SDK cannot separate the usage of a run from other sessions.
- A stop inside a turn. The user decided this.
- Weekly windows of one model, such as Opus. If one is full, the agent fails and the run asks, as today.
- A change of the ceilings of a waiting run. The user can continue early instead.
- The usage of the check scripts. `docs/known-problems.md` has its own plan.

## Decisions

### D1: `usageLimits` is an object in the settings

`Settings` gets an optional strict object with the optional keys `fiveHour` and `sevenDay`. Each value is an integer from 1 to 100. An object without a key is the same as no object. The names are close to those of the SDK, and an object leaves room for other windows.

### D2: `src/usage.ts` reads the usage

`readUsage(role)` starts a query with the environment of `agentEnv()` and a prompt stream that sends nothing. It loads no settings, hooks or MCP servers, and it saves no session. It reads the usage, closes the query and returns `{ fiveHour, sevenDay }`, each with `percent` and `resetsAt`. It has a limit of 30 seconds and tries twice.

- A window that is `null` beside a reported one counts as 0%, because an unused window has no data.
- No window at all, a missing percentage or `rate_limits_available: false` is an error.

`readUsage` is part of the exported object `agents`, so the scripted tests replace it.

Alternatives:
- The event `rate_limit_event` in the messages of an agent. It arrives only during a turn, and its percentage is optional.
- A direct HTTP request with the token of the sign-in. The workflow must then handle a credential.

### D3: One function decides before each turn

`usageStop(state, role)` returns `null` or a stopped state. It reads nothing without a ceiling. The four steps call it immediately before the agent call. `pick` calls it only if an agent will pick, and before it opens the worktree.

The comparison uses `utilization >= ceiling`. The SDK documents that field, and not the precise one, as the correct one for limits.

The stop uses `stop()` with the new question kind `usage-limit` and the current phase as `next`. It opens no new rounds. `state.answer` stays, so an answer that no agent used is not lost.

The corrections inside `ask()` get no check. They belong to the same turn and are short.

`prepare` calls `readUsage` once if a ceiling is set, before the worktree opens. It checks only that the usage is readable. A reached ceiling stops the run in `pick`, where it can wait.

### D4: The question holds the time and the windows

`question` gets two optional fields:
- `resumeAt`: the latest reset of the reached windows plus one minute. It is 30 minutes from now without a reset time or without a reading.
- `ignore`: for each reached window, the time until which an early continuation ignores it. This is the reset time, or `resumeAt` without one. Without a reading, both windows get one hour from the continuation.

On a continuation, `ask-user` copies `ignore` to the new field `usageIgnored` of the run state. `usageStop` skips a window while the current time is before that value. It does not read the usage if it skips all windows that have a ceiling.

An automatic continuation needs no flag. It comes after the reset, so the copied times are already in the past. Two cases have no reset time in the past: a window without a reset time, and a failed reading. The resume data thus gets `automatic: true` from the schedule, and `ask-user` then copies nothing. The field is optional, and the form in Studio describes it as internal.

### D5: A schedule in the database continues the run

`src/resume.ts` has a small workflow `resume-run` with the input `{ runId, resumeAt }`. It reads the run and compares the status and the `resumeAt` of its question. If both match, it resumes the run with an empty answer and `automatic: true`. If not, it does nothing.

`ask-user` creates the schedule immediately before it suspends. `resumeAt` is at least one minute later, so the run is suspended by then. If the schedule cannot be created, the run waits without `resumeAt`, and the question says that it does not continue alone. Each resume first deletes the schedules of that run. It finds them with `list({ workflowId: 'resume-run' })` and the run ID in the input.

`refuse()` removes `resumeAt`. A failed check thus becomes a normal wait for the user, without a new schedule.

Alternatives:
- `sleepUntil` of Mastra. The user cannot end the sleep early with a button.
- A timer in the process. It is lost at the end of the process, and two processes could both continue the run.
- `launchd` or `cron`. This is one more system to install and to clean.

### D6: An empty answer continues the run

`answer` in the resume schema gets the default `''`, so the Resume button works with an empty form. The other questions still ask again after an empty answer. For `usage-limit`, `ask-user` accepts it. A text is optional and goes to the next agent as today.

The stop and its continuation go into `answers.json` as every other question. The reviewer thus also sees them. This does no harm, and it needs no exception in `run-records`.

The suspend payload gets `kind` and `resumeAt`. `continue <run-id>` reads them and refuses each other kind before it resumes, so the records get no empty answer.

### D7: The command line starts the scheduler and follows the run

`Outcome` of the status `waiting` gets `resumeAt`. If it is set, `cli.ts` shows the question, calls `mastra.startWorkers()` and reads the stored run every 5 seconds. It stops when the run has ended or waits without `resumeAt`. It then shows the outcome from the stored run, so it does not matter which process continued the run. A new stop at a ceiling shows the new question and continues to wait.

The command line must not restart crashed runs, because `start` has its own recovery. `cli.ts` sets `OPENSPEC_WORKFLOW_RECOVERY=off` before it imports `run.ts`, and `mastra/index.ts` turns that into `recovery.workflows`. Studio keeps its behavior.

Alternative: exit with 2 as today, and let only Studio continue runs. A user of the command line would then get no automatic continuation.

### D8: The order with `agent-profiles`

`readUsage` gets the role, although all roles use one account today. The change that comes second connects the two:
- `readUsage` uses the environment of the profile of the role.
- `usageIgnored` holds its times for each profile, because each profile has its own windows.
- `prepare` reads the usage once for each profile in use.

## Risks / Trade-offs

- [The function of the SDK is experimental] → The version of the SDK is fixed. One module calls it, and one script, `src/testing/usage.ts`, tests it without a prompt. A failure stops the run with a clear cause, and the user can continue.
- [One long turn can go far above the ceiling] → The user accepted this. The README recommends a ceiling with a reserve.
- [Each turn starts about one second later] → This is small beside a turn of minutes.
- [The user and the schedule can continue the same run at the same second in two processes] → `ask-user` takes the lock of the worktree, so only one works inside a batch. Between two batches, `pick` takes the lock and the second one stops there.
- [The computer sleeps or no process runs at the planned time] → The schedule stays in the database and runs with the next process. The README says that Studio or the command must be open.
- [A process that continued a run dies] → The command line in another terminal waits without an end. Ctrl-C ends it, and `start` recovers the run as today.

## Migration Plan

1. Merge `improve-run-feedback` and archive that change.
2. Implement this change. The new fields are optional, so waiting runs continue.
3. To go back, first finish or continue each run that waits at a ceiling, and remove `usageLimits` from the settings. The earlier version refuses the unknown setting and the new question kind.
