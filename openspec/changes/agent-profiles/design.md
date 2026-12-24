# Design

## Context

See proposal.md for the motivation. This design uses the code of the branch `openspec/improve-run-feedback`. These facts shape the approach:

- `cleanEnv()` removes `CLAUDE*` but keeps `CLAUDE_CONFIG_DIR`. `agentEnv()` starts from it, so all agents use the profile of the workflow process.
- `baseOptions()` sets the environment of the arbiter. `optionsFor()` sets the environment of the other two roles.
- `ask()` calls `getSessionInfo()` of the Agent SDK in the workflow process. That function reads the `CLAUDE_CONFIG_DIR` of the process and has no option for another folder.
- A test on macOS showed that `CLAUDE_CONFIG_DIR=~/.claude` is not the main profile: `claude auth status` reports no sign-in. Without the variable, the same command reports the sign-in.
- `claude auth status` prints JSON with `loggedIn`. Without a sign-in, it exits with 1.
- A session file is at `<configuration folder>/projects/<project>/<session ID>.jsonl`. The session ID is a UUID that the workflow chooses.
- `turn()` spreads the settings of the run into the input of each agent call.
- The work order and the review request hold the complete input of a round.

## Goals / Non-Goals

**Goals:**
- One module knows what a profile means.
- No change of `process.env`, because the Mastra server can work on more than one run.
- Stored runs without the new fields continue.

**Non-Goals:**
- Names for profiles in a separate file. A path is enough for a local tool.
- Protection against a sign-in that expires during a run. That error already becomes a question.

## Decisions

### D1: `profiles` is an object in the settings

`Settings` gets an optional strict object with the optional keys `default`, `arbiter`, `implementer` and `reviewer`. Each value is `main` or a path that is absolute or starts with `~/`.

`src/profiles.ts` holds the schema and these functions:
- `profileOf(profiles, role)` returns the entry of the role, or else the default, or else `undefined`.
- `configDir(profile)` returns the folder. For `undefined` it uses the variable of the process, or else `~/.claude`.
- `applyProfile(env, profile)` returns the environment of an agent.
- `overrideProfiles(profiles, override)` combines two selections.
- `checkProfiles(profiles)` does the checks of D4.

Alternative: one environment variable for each role. It would not be part of the run state, so an answer could use a different profile without a warning.

### D2: `main` removes the variable

`applyProfile` deletes `CLAUDE_CONFIG_DIR` for `main` and sets the absolute path for each other profile. A path that is the same as `~/.claude` becomes `main`, because of the sign-in fact above. For `undefined`, the variable stays as it is.

`agentEnv` gets the profile as a parameter. `optionsFor` passes it for all three roles, so `baseOptions` no longer decides the environment alone. The test commands, the setup commands, `git` and `openspec` keep the environment of `cleanEnv()`.

### D3: The workflow finds the session file itself

`ask()` looks for `projects/*/<session ID>.jsonl` in the folder of the profile. This replaces `getSessionInfo()`. The session ID is unique, so the name of the project folder does not matter.

A changed profile keeps the session ID. The new profile does not have the file, so `ask()` starts a session there with the same ID. The temporary folder comes from the ID and thus also stays. If the user goes back to the first profile, the old session continues, and the next message again holds the complete input.

Alternatives:
- Change `process.env` around `getSessionInfo()`. Another run in the same process could then get the wrong profile.
- A child process with the correct variable. It is slower, and `mastra dev` bundles the code, so the path of the child script is fragile.

### D4: The check of the profiles

`checkProfiles` collects the profiles that the three roles use and checks each one once:
1. The folder exists. This comes first, so that no command creates a folder for a wrong path.
2. `claude auth status` with the environment of the profile exits with 0 and reports `loggedIn: true`.
3. `skills/openspec-apply-change/SKILL.md` exists for the implementer, and `skills/openspec-verify-change/SKILL.md` exists for the reviewer. The arbiter needs no skill.

A role without a named profile gets no check, so the behavior without the setting does not change. The error never holds the output of `claude auth status`, because that output has an email address.

`prepare` runs the check before it opens the worktree. The function is part of the exported object `agents`, so the scripted tests can replace it.

### D5: The option `--profile`

`--profile <value>` sets all roles. `--profile <role>=<value>` sets one role. The user can repeat the option. The parser applies the value for all roles first, so the order does not matter. An unknown role or a repeated role is an error.

A value for all roles becomes `{ default: value }` and replaces the complete selection. `cli.ts` removes the options from the arguments as it does for `--decision`, because an answer can start with a dash. The workflow expands `~/`, because the shell does not expand it after `=`.

### D6: An answer changes the settings in the run state

The resume data of `ask-user` gets an optional `profiles` with the schema of D1. Studio shows the field from that schema. `default` in this object has the meaning of `--profile <value>`.

`ask-user` combines the selections and runs `checkProfiles` on the result. A failure uses `refuse()`, so the run waits again with the problem and the old selection. After a success, `state.settings.profiles` has the new selection. All later steps read it from there. If a batch is open, `ask-user` also writes the new profiles to its `batch.json`.

The check runs only if the answer has a selection. An answer without one stays as fast as before.

### D7: The record

`batch.json` gets `profiles` with one entry for each role. The value is the text that the user gave, or `null` for the profile of the process. The run report does not change.

## Risks / Trade-offs

- [The location of the session files is not a public contract of the Agent SDK] → One function holds the pattern. The script of task 5.1 fails if an agent does not resume its session.
- [A new session in a batch does not know the earlier discussion] → Each message holds the complete input of the round. The README recommends a change between sections.
- [A path of the user goes into the store repository] → The README says so. The record holds no account data.
- [The two profiles have different personal rules, for example a `CLAUDE.md`] → The README names this effect. The workflow already disables hooks, memory and output styles.

## Migration Plan

1. Merge `openspec/improve-run-feedback` and archive that change.
2. Implement this change. The new fields are optional, so waiting runs continue.
3. To go back, remove `profiles` from the settings and use the earlier version. A run whose state has `profiles` must finish first, because the earlier settings schema is strict.
