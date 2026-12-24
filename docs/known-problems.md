# Known problems

## A leftover background command holds an agent session

Status: fixed on 2026-12-24 with option 1. Seen on 2026-12-23 in section 1 of a run, with the Agent SDK 0.3.356.

### What happened

The times are UTC.

| Time | Event |
| --- | --- |
| 15:13:10 | The implementer searches the `claude` binary with `grep -aoE ".{0,200}<name>..."`, for two names. |
| 15:15:10 | The command passes the limit of 120 seconds. Claude Code moves it to the background. |
| 15:15:46 | The implementer tries to stop it with `pkill -f 'grep -aoE ...'`. The pattern does not match, because the shell adds options such as `--color=auto`. |
| 15:16:30 | The implementer sends its final answer through `StructuredOutput`. |
| 15:41:17 | The command ends. Claude Code wakes the agent with a notification. |
| 15:41:23 | The agent sends the same answer a second time. The session ends, and the workflow starts the tests. |

The run lost 25 minutes. During that time one CPU core was busy, and Studio showed a running step without progress.

### Cause

- The SDK sends a `result` message immediately after the final answer. The process stays open while a background command of the agent runs.
- `@mastra/claude` 0.3.5 reads messages until the process ends. It does not stop at the first `result`.
- When the command ends, the agent gets a new turn and must answer again. The wrapper keeps only the last `result`, so **the second answer replaces the first one**. In this run both were equal. In a test, the second answer was only "The background command finished with exit code 0".

The agent timeout does not help here. It was 120 minutes, and a limit of 40 minutes would also not stop a wait of 25 minutes. If the timeout ends such a session, the workflow loses the answer that the agent already gave.

### Tests

Each test used one real agent that started `sleep` for about 40 seconds and then answered.

| Method | Session ends after the answer | Command stopped | First answer kept |
| --- | --- | --- | --- |
| None | after 43 s | no, it ran to its end | no |
| `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` in `env` | after 1 s | yes, at the timeout of the command | yes |
| `query.stopTask()` for each live task, from a `PostToolUse` hook on `StructuredOutput` | after 1 s | yes | yes |
| `query.close()` from the same hook | after 2 s | yes | yes |
| Abort of the `abortController` from the same hook | after 3 s, with an error | yes | yes, but the wrapper throws it away |

In the test with the variable, the command ran in the foreground with a timeout of 4 seconds. The other tests used `run_in_background`.

### Options for a fix

1. Set `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` in `agentEnv()`. A command that passes its timeout then stops, and the agent sees the error. This is one line and removes the cause. An agent can no longer start a server with `run_in_background`.
2. Add a `PostToolUse` hook on `StructuredOutput` in `ask()`. It saves the answer and starts a short timer. If the session is still open after the timer, `ask()` aborts it and returns the saved answer. This also covers causes that we do not know yet. The wrapper does not give access to the `Query` object, so `stopTask()` and `close()` need a direct call of `query()`.

### Limit of the fix

The variable stops only the background commands of Claude Code. An agent can still start a process with `&` in the shell. No test shows if such a process holds the session open.

## The check scripts use more of the Claude limit than the workflow agents

Status: fixed on 2026-12-23. The scripts with real agents are gone. Seen on 2026-12-23 in the run of `improve-run-feedback`, sections 1 to 11.

### What happened

The implementer and the reviewer run scripts from `src/checks`. Most of these scripts start real Claude sessions in temporary folders. The sessions use the same account and the same limits as the run.

The shares come from list prices, calculated from the session transcripts.

| Source | Share of the cost |
| --- | ---: |
| Sessions that the check scripts started | 55% |
| The three agents of each section | 45% |

The run used most of a 5-hour window, and the check scripts used more of it than the workflow agents.

### Cause

- The scripts call the production code (`ask()`, the roles or the complete workflow). They get the models of `MODELS` in `src/agents.ts`: Opus for the arbiter and the reviewer, Sonnet for the implementer. No setting selects another model.
- The implementer and the reviewer both run the scripts that a task names. A fix round can run them again.
- Task 11.1 asks for all scripts in `src/checks` that need no private store. Task 11.2 asks for a complete sample run.
- The run report does not show this usage, so nobody sees it during the run.

`npm test` is not a cause. Its loop tests use scripted agents and no model.

### Fix

- `npm test` covers the deterministic parts of the deleted scripts, with scripted agents or a replaced SDK agent.
- `ask()` refuses to start a real agent under `npm test`.
- A rule in `openspec/config.yaml` keeps checks with a model out of the tasks of later changes.

No test covers the quality of the decisions of a model, or the enforcement of permissions and hooks by the Claude Agent SDK.
