# OpenSpec development workflow

A local Mastra workflow that builds an OpenSpec change one section at a time with three Claude agents.
The arbiter and the reviewer run on Opus. The implementer runs on Sonnet.

> **Warning:** The agents run shell commands on your computer without a sandbox and without a question to you.
> They get your environment variables, except the ones that "The environment of agents and commands" names. A secret such as `GH_TOKEN` or `AWS_SECRET_ACCESS_KEY` reaches them.
> Use the workflow only with repositories and changes that you trust, and start it from a shell without such secrets.

## Before you start

- Sign in to Claude Code (`claude auth status`). The workflow removes every `ANTHROPIC_*` variable, so it never uses an API key.
- Install `openspec` and the user skills `openspec-apply-change` and `openspec-verify-change`.
- Commit the change in its store.
- Set `repoPath` to the absolute path of any git repository. The workflow creates its own worktree. Your folder and its uncommitted work stay as they are.

## Use

```sh
npm install
npm run workflow -- start settings.json         # start, or continue after the last approved batch
npm run workflow -- answer <run-id> "<text>"    # answer the question of a waiting run
npm run workflow -- answer <run-id> "<reason>" --decision <decision>   # decide on an unverified check
npm run workflow -- list
npm run dev                                     # Mastra Studio on http://localhost:4111
```

`settings.example.json` shows the settings. The exit code is 0 for done, 1 for failed, and 2 for a run that waits for you.
The databases are in `~/.local/share/mastra-openspec-workflow`. Set `OPENSPEC_WORKFLOW_DATA` to move them.

## Questions and answers

> **Warning:** Do not write a secret in an answer. Each answer goes into the change folder, and the store repository keeps it.

The workflow saves each question with your answer in `answers.json`, before an agent can use the answer.

| Question | File |
| --- | --- |
| Inside a batch | `runs/<number>-<section>/answers.json` |
| At a checkpoint | The file of the batch before the checkpoint |
| Without a batch | `runs/answers.json` |

- Each entry has an ID (`a1`, `a2`), the kind and the phase of the question, the text, your answer and the time.
- `changedDocuments` names the documents that changed while the run waited.
- The workflow also saves an answer that it refuses.
- If the change folder is gone, or the write fails, the run keeps the answer and waits. It does not create the change folder.
- The next answer after the repair writes the kept answers first, in their order and with their own times. No agent starts before that write.
- The reviewer gets the questions and answers of its batch in each round.
- The next store commit holds the file.

## Differences from the plan

The implementer reports each difference from the spec, the design or a task text. The workflow gives it an ID, such as `2-d1`. The reviewer gives each one a state, with a reason.

| State | Meaning | Effect |
| --- | --- | --- |
| `raised` | It contradicts a spec, the proposal, the design or a task text. | It becomes a finding, and the arbiter decides on it. |
| `accepted` | It contradicts no document and needs no more work. | The report lists it. |
| `deferred` | It contradicts no document, and it depends on work that does not exist yet. | It becomes a finding, and the arbiter decides on the deferral. |

- The arbiter accepts a deferral with the route `move`, which names the open task of a later section. With any other route, the difference is `raised`.
- The review of the batch with that task gets the difference again, and gives it `raised` or `accepted`.
- The final review gets each difference that is still deferred. Neither review can defer it again.
- After you edit a document during a wait, the next review gives each difference of the batch a state again.

## Routes of a finding

The arbiter gives each finding one route.

| Route | Effect |
| --- | --- |
| `fix` | The implementer fixes it now. |
| `gap` | It becomes a documented limit in `gaps.md`. |
| `task` | It becomes a new task of this change. |
| `project` | It becomes a project task in the report. |
| `move` | A later task covers the requirement or brings the missing work. |
| `reject` | The finding is wrong, and the arbiter gives the proof. |
| `amend` | The work is right, and the design or a task text is wrong. |

## Wrong documents

The arbiter can correct the design and a task text, but not a spec or the proposal.

- `amend` needs a finding below CRITICAL that contradicts only the design, a task text or both.
- Each amendment quotes the old statement and gives the new one, a reason and the evidence. It needs one amendment for each document that the finding contradicts.
- The commit of the batch adds each amendment to the section "Corrections" of `design.md`. Without a `design.md`, the workflow creates it.
- The original text stays. The agents follow the correction, and the last correction of a statement counts.
- If you change an amended statement during a wait before the commit, the workflow drops the amendments and the decision of that finding. The next review can report it again.
- For a wrong spec or proposal, the run stops with a question that names the document and the findings. Change the document, then answer. The review runs again.

## Checks that the reviewer cannot do

The run asks one question for each check that the reviewer cannot do. No agent starts before each check has a decision.
Give the decision with `--decision`. The text is your reason, and it can be empty.

| Decision | Effect |
| --- | --- |
| `waive` | The check gets the result `skipped`. There is no finding. |
| `gap` | The check gets the result `skipped`, and its finding becomes a documented gap. |
| `project` | The check gets the result `skipped`, and its finding becomes a project task. |
| `run` | The reviewer tries the check again. If it still cannot, the run asks again. |

- The workflow never reads a decision from your text. Without `--decision`, the run asks the same question again.
- Only your decision can skip a check. The report lists each skipped check, and the final review gets them.
- Other questions need a text, and the workflow ignores a decision for them.

## Traces and metrics

Each run records its traces, metrics and logs in `observability.duckdb`, in the same folder. Studio shows them under Traces, Metrics and Logs. Nothing leaves your computer.

- Only one process can open the DuckDB file. The second one prints a warning, works as usual, and records nothing. The runs themselves are in `mastra.db`, which has no such limit.
- To record a run from the command line, stop Studio first. Start Studio again after the run. A run that you start in Studio is always recorded.
- If Studio starts during a run, it shows no traces. Restart it after the run.
- The traces hold the prompts and the answers of the agents, and the input of each tool. A filter redacts fields with names such as `token` or `password`, but not a secret inside a text.
- The file grows with each run. To clear it, stop all processes and delete `observability.duckdb` and `observability.duckdb.wal`.

## The worktree

All agents, the tests and the commits of a change use one worktree. The settings have a default for each part:

| Setting | Default |
| --- | --- |
| `branch` | `openspec/<change>` |
| `base` | The default branch of `origin`, as you last fetched it. Without an `origin`, the `HEAD` of your repository. |
| `worktreePath` | `<repository>-worktrees/<change>`, beside the repository |
| `setupCommands` | The install command for the lockfile in the top folder: yarn, pnpm, npm or bun. Without a lockfile, nothing. |

- The workflow does not fetch. Fetch first if the base must be new.
- The worktree starts from a commit, so it has none of your uncommitted work and no ignored file, such as `.env`. Add a command to `setupCommands` to copy one.
- The branch identifies the worktree. A `start` or an `answer` finds the folder that has the branch, also after `git worktree move`. If the branch exists, `base` has no effect.
- If the folder is gone, the workflow makes it again from the branch. Uncommitted work of a stopped batch is then lost.
- The setup commands run once in each worktree. They run again after a failure, or when the commands change.
- Only one run at a time works in the worktree. A second `start` fails while the first one works.
- The workflow never removes the worktree or the branch. After you merge the branch, use `git worktree remove <folder>`.

After a crash, `start` finds the same worktree. An agent of the crashed run can still finish its turn there, and `start` fails until it stops. If it has uncommitted work, `start` stops and names the files. Commit them or remove them, and start again.

## The environment of agents and commands

The result of a run does not depend on the way you started it, for example from Studio.

- The agents, the test commands, the setup commands, git and `openspec` run without `NODE_ENV`, `PORT`, `ANTHROPIC_*` and `CLAUDE*`. `CLAUDE_CONFIG_DIR` stays.
- A command can set its own value, for example `NODE_ENV=test yarn test`.
- The shell of the agents, the test commands and the setup commands is `/bin/bash`, also when your login shell is `zsh`. On macOS it is version 3.2.
- The agents cannot use the background commands of Claude Code (`run_in_background`). A command that passes its timeout stops, and the agent sees the error. This does not cover a process that an agent starts with `&` in the shell.
- Each implementer session and each reviewer session has its own temporary folder, `openspec-<8 characters of the session ID>` in the system temporary folder. `TMPDIR` and the instructions of the agent name it.
- A resumed session gets the same folder. The workflow makes the folder again if it is gone, so its content can be lost while a run waits.
- The workflow removes the two folders after the batch commits.

## Deletes

A guard checks each delete command of the implementer and the reviewer before it runs: `rm`, `rmdir`, `unlink`, `find` with a delete, and `git clean`.

| Agent | Permitted folders |
| --- | --- |
| Implementer | Its temporary folder and the worktree |
| Reviewer | Its temporary folder |

- The guard denies a delete of a permitted folder itself, and of the `.git` file of the worktree.
- It resolves `..` and symbolic links. It knows `~`, `$TMPDIR`, `$PWD` and `$HOME`.
- It denies what it cannot prove: another variable, a command substitution, or a delete through `xargs`. The message names the permitted folders.
- In the worktree, `find` with a delete needs a `-name` test that does not match `.git`.
- An error in the guard denies the command.

The guard reads only the text of the command, so it has these limits:

- It does not see the deletes of a script or a tool, for example `./clean.sh`, `npm run clean`, `yarn clean` or a `node -e` call.
- It does not see a command that another program starts, such as `timeout`, or a command name in a variable.
- It does not see the commands that a shell reads from a pipe or a here-string, for example `cat x | bash` or `bash <<< "$text"`.
- It does not check other ways to lose a file, such as `mv`, `git rm` or a redirect with `>`.
- It prevents mistakes. It does not stop an agent that wants to avoid it.

## The loop

The workflow runs `openspec validate --strict` on the change at three points:

- **At the start of a run.** This is the first step. A failure or an unknown change ends the run as failed, before it creates a worktree, a branch or a run record.
- **After your answer, if a document changed while the run waited.** A failure keeps the run waiting. The question then starts with the output of the validation, and no agent starts.
- **Before the commits of a batch.** The check includes the edits of the workflow. A failure restores the documents and stops the run with a question.

Each batch then goes through these steps:

1. The arbiter picks the first section with open tasks. The parser checks the pick.
2. The implementer does the tasks. The workflow then runs `testCommands`. A failed command goes back to the implementer and uses a round.
3. The reviewer reviews the tasks. The arbiter routes each finding and gives a verdict: commit, fix or stop.
4. A commit verdict makes one commit in the code and one in the store. A batch that changed no code has no code commit. The store commit holds only the folder of the change.
5. After the last section, a final review covers the whole change.

The run stops with a question after three rounds, when a finding comes back after a fix, when an agent asks, when a check cannot run, or when a step fails.
You can correct the spec before you answer. The review then runs again.
An answer after a limit opens three new rounds.
A spec or a proposal that the arbiter finds wrong also stops the run. See "Wrong documents".

## Files in the change folder

- `gaps.md`: the documented gaps.
- `design.md`: the commit of a batch adds the amendments to its section "Corrections".
- `runs/report.md`: the run report, with each skipped warning, each skipped check and the project tasks. It also has these sections:
  - "Document changes": each amendment, each stop for a wrong spec or proposal, and your edits of them during a wait.
    The report shows only the edits that belong to an approved batch.
    The answer to a question without a batch is only in `runs/answers.json`.
  - "Accepted differences": each difference that the reviewer accepted, with the reason.
- `runs/answers.json`: the questions and answers that belong to no batch.
- `runs/<number>-<section>/`: each work order, test result, review, verdict and answer. `approved.json` marks an approved batch.

## Limits

- The implementer and the reviewer have a free shell, except for the guard on deletes. The workflow checks afterwards that the reviewer changed nothing and that the implementer made no commit and changed no document. This is detection, not a sandbox.
- `git push` fails for the agents, because their environment rewrites every push URL. A remote with its own `pushurl` avoids that rewrite.
- To drop a stopped batch, clean the worktree yourself, and then use `start`.
- A worktree shares the git configuration and the hooks of your repository. An install script that changes them, such as husky, changes them for both.

## Checks

`npm test` runs the loop with scripted agents and uses no model. Under `npm test`, `ask()` refuses to start a real agent.

The tests cover the deterministic parts only. They do not show if a prompt leads to good decisions, or if a new version of the Claude Agent SDK still enforces the permissions and the hooks. Watch a real run after a change of a prompt or an update of the SDK.
