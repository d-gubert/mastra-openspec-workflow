# Design

## Context

See proposal.md for the motivation. These facts shape the approach:

- `roles.ts` sends each message through `ask()`. Its `check` function sends an answer that breaks a rule back to the same session, up to 3 times. All new rules use this mechanism.
- One batch is one section with three new sessions. A fix round and an answer resume those sessions, sometimes days later.
- `RunState` is the state between the steps. Mastra stores it when a run waits.
- `approved.json` is the only source for later batches and for the report. `BatchRecord` parses it, also for old runs.
- `prepare` already validates the change, but only after the `status` call and the clean check.
- `mastra dev` sets `NODE_ENV` and `PORT` in the workflow process.
- `src/checks/environment.ts` tested the next three facts with a real agent and the Agent SDK 0.3.356.
- An SDK `PreToolUse` callback runs and can deny a command, with `disableAllHooks: true` and `permissionMode: 'dontAsk'`.
- `CLAUDE_CODE_SHELL=/bin/bash` in `env` selects `/bin/bash`, also when `SHELL` is `/bin/zsh`. Without the variable, a control run used `zsh`.
- The shell of the agent sees the `TMPDIR` that `env` gives.
- `/bin/bash` on macOS is version 3.2.

## Goals / Non-Goals

**Goals:**
- The parser enforces each rule that it can check. The prompts explain the rules.
- Each new field in a stored record has a default.
- The scripted tests cover the loop without a model.

**Non-Goals:**
- Protection against an agent that wants to avoid the guard.
- A migration of runs that wait during the update.

## Decisions

### D1: A probe comes before the environment work

A script in `src/checks` uses a real agent and proves three facts:
- An SDK `PreToolUse` callback runs, and can deny a command, with `disableAllHooks: true` and `permissionMode: 'dontAsk'`.
- `CLAUDE_CODE_SHELL=/bin/bash` selects `bash`.
- The shell of the agent sees the `TMPDIR` that `env` gives.

If the callback does not run, remove `disableAllHooks` and prevent the personal hooks in another way. That changes the isolation of the agents, so the implementer must stop and ask the user first. If a variable does not work, find the setting that does and correct this document.

### D2: One function makes the environment

`cleanEnv()` in a new module `src/env.ts` copies `process.env` without `NODE_ENV`, `PORT`, `ANTHROPIC_*` and `CLAUDE*`. `CLAUDE_CONFIG_DIR` stays. `runCommand` and `git` use it as it is. `agentEnv` adds the block on `git push`, `CLAUDE_CODE_SHELL` and `TMPDIR`.

`git` uses it too, because a commit starts the hooks of the repository. Alternative: delete the variables from `process.env` once. That would change the Mastra server in the same process.

### D3: `/bin/bash` for agents and commands

`runCommand` gets `shell: '/bin/bash'` in place of `true`, which means `/bin/sh`. The prompts of the implementer and the reviewer name version 3.2 and its limits: no `mapfile` and no associative arrays. Alternative: a setting for the path. No one needs it yet.

### D4: The temporary folder comes from the session ID

- The path is `<tmpdir>/openspec-<first 8 characters of the session ID>`, resolved with `realpath`. A resumed session gets the same path without new state.
- The short name leaves space for Unix sockets, whose paths have a limit of 104 bytes on macOS.
- `ask` creates the folder before each message if it is not there. macOS can remove old temporary files while a run waits, so the content is not durable.
- The commit step removes both folders after the store commit. A failure only writes a log line.
- The arbiter has no shell and no write tool, so it gets no folder.
- The folder is an additional directory of the session. The implementer can also use `Edit` and `Write` there.

### D5: The delete guard is an SDK hook

A new module `src/delete-guard.ts` has a pure function `checkDelete(command, { cwd, tmp, allowed, protectedPaths })`. It returns a reason for a denial, or null. The `PreToolUse` callback for `Bash` calls it. An unexpected error in the guard denies the command.

How it reads a command:
- It splits the command at `;`, `&&`, `||`, `|`, `&`, new lines and parentheses, and it respects quotes. It looks only at the command position, so `docker run --rm` is no delete.
- It follows a literal `cd` for the segments after it. The start folder is the `cwd` of the hook input.
- It looks behind `sudo`, `env`, `command` and variable assignments. It also reads the text of `bash -c` and `sh -c`.
- It checks `find` with `-delete` or with `-exec rm`: each start path must be in a permitted folder. `git clean` must run in one.
- It denies a delete through `xargs`, because the paths are not in the command.

How it checks a path:
- It expands `~`, `$TMPDIR`, `$PWD` and `$HOME`. Any other variable or a command substitution is a denial.
- For a pattern, it checks the folder before the first wildcard. A `..` after a wildcard is a denial.
- It resolves the parent folder with `realpath`, and the last part only if the path ends with `/`. A delete of a link removes the link, not its target.
- The permitted folders themselves and `<worktree>/.git` are protected. A pattern that can match `.git` in the worktree is a denial.

Alternatives: deny rules such as `Bash(rm:*)` would also block the permitted deletes. The SDK sandbox is stronger, but it needs exceptions for Docker and for package caches, and two sections of the first run used Docker.

### D6: `validate` is its own step

`createStep({ id: 'validate' })` takes and returns the settings and runs before `prepare`. The call in `prepare` goes away. The call before a commit stays.

`ask-user` validates when the documents changed. A failure uses the same pattern as a missing worktree: the step returns the question with the problem at its start, and the run waits again.

### D7: The gap selection is a part of the pick

- `Pick` extends `Batch` with `gaps: [{ finding, reason }]`. `pickBatch` compares only the section and the tasks with the expected batch.
- `parseGaps()` reads `gaps.md`, not `approved.json`, so an edit of the user counts. The message to the arbiter holds the entries.
- `BatchState.gapContext` holds the full text. `WorkOrder` and `ReviewInput` get it in each round. The final batch gets all entries, because it has no pick.
- `batch.json` gets the selection with its reasons.

Alternative: give all gaps to each batch. This is simpler and safe with a few gaps, but the text grows with each section. The saved selection makes a wrong omission visible.

### D8: Differences

- `WorkResult.deviations` stays a list of texts. The prompt asks for new differences only, because an agent words the same one in a new way each round.
- The implement step gives each text an ID: `<section>-d<number>`. The numbers continue after the approved batches, as the finding IDs do.
- `Review.differences` has `{ id, state, reason, finding }`. `checkReview` compares the IDs with the open differences of the input. `raised` and `deferred` need a finding.
- The state `deferred` is a proposal. The reviewer does not see the later sections, so its reason names the missing work and not a task.
- The arbiter accepts the proposal with the existing route `move` and `toTask`. `checkVerdict` already requires an open task of a later section. With any other route, the finding is a normal finding of this batch, and the decide step changes the state to `raised`.
- `BatchState.differences` and `BatchRecord.differences` hold `{ id, text, state, reason, finding, toTask }`. The review step stores a state only when the review goes on to the arbiter.
- A batch starts with the deferred differences whose `toTask` is one of its tasks. Its review cannot defer them again. The newest record of a difference counts.
- The final batch starts with the differences that are still deferred. This happens only when the user removed the later task.
- When the documents changed during a wait, `ask-user` clears the states of the batch, except in the records of approved batches.

Alternative: give the titles of the later tasks to the reviewer. The arbiter can already read `tasks.md` and decides about scope, so the reviewer does not need them.

### D9: Contradictions

`Finding` gets `contradicts`, a list of `'spec' | 'proposal' | 'design' | 'task'` with the default `[]`. The reviewer names each kind that the work contradicts. The parser can then limit `amend` without a look at the text.

### D10: Skipped checks

- The stop for `notVerified` asks one question of the kind `not-verified` for each check. `ask-user` asks them one after the other, and no agent starts between them. Each check can thus get its own decision.
- `resumeSchema` gets an optional `decision`: `waive`, `gap`, `project` or `run`. The command line gets `--decision <decision>`. The text is the reason and can be empty for this kind only.
- Without a decision, `ask-user` returns the question again. The workflow never reads a decision out of the text.
- `ReviewCheck` extends `Check` with the result `skipped`, `finding` and `answer`. The other users of `Check` keep `pass` and `fail`.
- `checkReview` requires exactly one skipped check for each answer with `waive`, `gap` or `project`. It rejects a skipped check that names no such answer of the same batch.
- After `waive`, the skipped check has no finding. The report is its only trace.
- After `gap` or `project`, the skipped check has a finding with the severity WARNING. `DecideInput` gets the answers, and `checkVerdict` permits only the route that the user chose.
- After `run`, the reviewer tries the check again. If it still cannot do the check, the run asks again.
- In a later round, a skipped check can name a finding that already has its route.

Alternatives: let any answer excuse the check. Then an answer such as "no, run it" also excuses it. One decision for all open checks would be shorter, but two checks can need different decisions.

### D11: The route `amend`

- `Verdict.amendments` has `{ finding, document, old, new, reason, evidence }`, with `document` as `design` or `task`.
- One finding can have more than one entry. `checkVerdict` requires at least one entry for each document in `contradicts`, and no entry for another document. If two task texts are wrong, each one gets an entry.
- Each entry needs evidence. The finding needs a severity below CRITICAL, and `contradicts` with only `design` and `task`. A finding that also contradicts a spec or the proposal cannot get the route.
- `old` must occur in `design.md` or in `tasks.md`. The comparison ignores differences in white space. An old statement in the section "Corrections" also counts, so a correction can be corrected.
- The commit step adds the entries to `## Corrections` in `design.md`, before the validation. This file is one of the files that a failed commit restores.
- The prompts of all roles say that a correction replaces the old statement. The last correction of a statement counts.

A correction of a task text also goes into `design.md`, because the task line holds the check box and the parser reads it. Alternative: rewrite the old text. That would hide the first decision.

### D12: Stops for a wrong spec or proposal

`Verdict.documentStop` is `{ document: 'spec' | 'proposal', findings }` or null. A verdict that is not `stop` cannot have it. The question gets the kind `document`, and the answer record copies the document and the finding IDs.

The parser cannot prove that a spec is wrong. The prompt tells the arbiter to use this stop and never to order a fix that breaks a spec.

### D13: `answers.json` holds the questions

- Each batch folder can have `answers.json` with `{ id, kind, phase, question, check, decision, answer, at, changedDocuments, document, findings }`. `check` and `decision` are null for other kinds than `not-verified`. The IDs are `a1`, `a2` and so on.
- `ask-user` writes the entry when it gets the answer, before the other checks. An answer that the workflow refuses is thus also on record.
- `question` in `RunState` gets `kind`, `folder` and `documents`. A checkpoint uses the folder of the batch that it follows. Without a batch, the file is `runs/answers.json`.
- `documents` holds one hash for each document when the run stops. The comparison with the hashes at the answer gives `changedDocuments`. This also finds an edit that the user commits while the run waits.
- `BatchState.documentsHash` stays for the checks inside a batch.

The report reads `answers.json` of each approved batch, not a copy in `approved.json`. A checkpoint answer comes after `approved.json`, so a copy would miss it.

### D14: The commit message

The decide step compares the tested tree with the tree of `HEAD` and passes `codeChanged` to the arbiter. `checkVerdict` requires `codeCommit` when it is true and null when it is false. `storeCommit` stays required.

### D15: The report

`renderReport` gets three sections: "Document changes", "Accepted differences" and "Skipped checks". It takes the records and the answers as input and stays a pure function. A stop in a batch without an approval is in the batch folder only, because the report changes only at a commit.

## Risks / Trade-offs

- [A script or a tool such as `yarn clean` deletes files without the guard] → The README names this limit. The existing checks still find changes in the worktree.
- [The guard denies a harmless command, such as a delete of `$(mktemp -d)`] → The denial names the permitted folders and asks for a literal path.
- [The arbiter uses `amend` to excuse a wrong implementation] → Evidence, a verbatim quote and the limits by severity and document. The report shows each amendment.
- [The reviewer accepts a contradiction] → The prompt has a clear rule, a check with a real agent covers it, and the report lists each accepted difference.
- [The reviewer defers a difference to avoid a decision] → The arbiter must name an open later task, and the review of that task cannot defer again.
- [The arbiter omits a relevant gap] → The selection is in `batch.json`, and the final review gets all gaps.
- [An answer holds a secret and goes into the store repository] → The README and the text of the command line warn the user.
- [More rules cause more rejected answers] → `ask` stops after 3 tries with a question, so no work is lost.

## Migration Plan

1. Finish or drop each run that waits. Its stored state does not have the new fields.
2. Update the code. Old `approved.json` files parse, because each new field has a default.
3. To go back, use the old version. `BatchRecord` ignores unknown fields, but `Finding` and `Decision` are strict. The old version cannot read a record with `contradicts` or `amend`.
