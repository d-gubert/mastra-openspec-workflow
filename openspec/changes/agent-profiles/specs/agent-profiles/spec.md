# Spec Delta

## Purpose

Defines how the user selects the Claude profile of each agent role, so that one run can use more than one Claude sign-in and a waiting run can continue with another one.

## ADDED Requirements

### Requirement: The settings select a profile for each role
The settings SHALL accept an optional profile for each of the roles arbiter, implementer and reviewer, and an optional default. A role MUST use its own entry, or else the default. A role with neither MUST use the profile of the process that runs the workflow.

#### Scenario: Mixed profiles
- **WHEN** the default is the profile A and the entry of the implementer is the profile B
- **THEN** the implementer uses B, and the arbiter and the reviewer use A

#### Scenario: No selection
- **WHEN** the settings and the command line name no profile
- **THEN** each agent uses the profile of the process that runs the workflow

#### Scenario: Unknown role
- **WHEN** the settings name a profile for a role that does not exist
- **THEN** the run does not start, and the error names the unknown entry

### Requirement: A profile is main or a folder
A profile SHALL be the word `main` or the path of a Claude configuration folder. `main` MUST select the profile that Claude uses without a configured folder. A path MUST be absolute or start with `~/`. The path of the standard folder MUST mean the same as `main`.

#### Scenario: Main profile from another profile
- **WHEN** the workflow process uses another profile and the reviewer has the profile `main`
- **THEN** the reviewer uses the sign-in of the main profile

#### Scenario: Path in the home folder
- **WHEN** a profile is `~/.claude-personal`
- **THEN** the agent uses the folder `.claude-personal` in the home folder of the user

#### Scenario: Relative path
- **WHEN** a profile is `claude-personal`
- **THEN** the workflow refuses it, and the error names the permitted forms

### Requirement: The command line overrides the settings
The commands `start` and `answer` SHALL accept a profile for all roles and a profile for one role. A profile for all roles MUST replace the complete selection of the run. A profile for one role MUST replace only the entry of that role, in any order of the options.

#### Scenario: One role
- **WHEN** the settings select A for all roles and the user starts with `--profile reviewer=main`
- **THEN** the reviewer uses `main`, and the other roles use A

#### Scenario: All roles
- **WHEN** the settings have an entry for the implementer and the user starts with `--profile main`
- **THEN** all three roles use `main`

#### Scenario: Both forms
- **WHEN** the user starts with `--profile implementer=~/.claude-personal --profile main`
- **THEN** the implementer uses `~/.claude-personal`, and the other roles use `main`

### Requirement: An answer can change the profiles of a waiting run
An answer SHALL accept the same selection as the command line, also in Studio. The new selection MUST apply to the next message of each agent and to all later batches of the run. An answer without a selection MUST keep the selection of the run.

#### Scenario: Usage limit
- **WHEN** a run waits because the implementer reached its usage limit, and the user answers with another profile for the implementer
- **THEN** the implementer continues the same work with the new profile

#### Scenario: Next answer
- **WHEN** an answer changed the profile of the reviewer and a later answer names no profile
- **THEN** the reviewer keeps the changed profile

#### Scenario: Run from before this feature
- **WHEN** a run without a selection waits and the user answers with a profile
- **THEN** the run continues with that profile

### Requirement: The workflow checks each named profile
The workflow SHALL check each named profile that a role uses: the folder exists, it has a valid Claude sign-in, and it has the skill that the role needs. The check MUST come before the workflow creates a worktree, a branch or a session. The error MUST name the profile, the role and the problem.

#### Scenario: No sign-in at the start
- **WHEN** the user starts a run and the profile of the reviewer has no sign-in
- **THEN** the run fails, the error names the profile and the reviewer, and there is no new worktree or branch

#### Scenario: Missing skill
- **WHEN** the profile of the implementer does not have the skill `openspec-apply-change`
- **THEN** the run fails, and the error names the skill

#### Scenario: Wrong profile in an answer
- **WHEN** an answer names a profile without a sign-in
- **THEN** the run waits again with the same question and the problem, and it keeps the earlier selection

#### Scenario: Unused default
- **WHEN** each role has its own entry and the default has no sign-in
- **THEN** the run starts

### Requirement: A session stays in its profile
The workflow SHALL resume an agent session only in the profile that has it. If the profile of the role does not have the session, the agent MUST start a new session with the complete message of the workflow, and the log MUST say so when the batch already started.

#### Scenario: Fix round
- **WHEN** a role uses another profile than the workflow process and gets a second message in a batch
- **THEN** the agent resumes its session

#### Scenario: Change inside a batch
- **WHEN** an answer changes the profile of the implementer inside a batch
- **THEN** the implementer starts a new session with the work order, and the log names the role and the new profile

#### Scenario: Unchanged roles
- **WHEN** an answer changes only the profile of the implementer
- **THEN** the arbiter and the reviewer resume their sessions

### Requirement: The profiles are on record
The record of each batch SHALL name the selected profile of each role. After a change inside the batch, it MUST name the new profile. The record MUST NOT hold an account name, an email address or a credential.

#### Scenario: Look at a batch later
- **WHEN** a batch ran with `main` for the arbiter and `~/.claude-personal` for the implementer
- **THEN** the record of the batch shows these two values
