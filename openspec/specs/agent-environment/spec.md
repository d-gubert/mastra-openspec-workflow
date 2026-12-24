# agent-environment Specification

## Purpose

Defines the environment in which the agents and the commands of a run work, so that results do not depend on the way the workflow started and an agent does not delete foreign files.

## Requirements

### Requirement: Clean environment
The agents and the commands that the workflow runs SHALL NOT get the variables `NODE_ENV` and `PORT`, or a variable of the Claude sign-in or of a parent Claude session. The agents keep the variable that names the Claude configuration folder.

#### Scenario: Start from the development server
- **WHEN** the workflow runs in a process with `NODE_ENV=production` and `PORT=4111`
- **THEN** a test command, a setup command and the shell of an agent see neither variable

#### Scenario: Command sets its own value
- **WHEN** a test command is `NODE_ENV=test yarn test`
- **THEN** the command runs with `NODE_ENV=test`

### Requirement: One shell for agents and commands
The shell of the agents, the test commands and the setup commands SHALL run in `/bin/bash`, whatever the login shell of the user is.

#### Scenario: Login shell is zsh
- **WHEN** the login shell of the user is `zsh` and an agent runs a shell command
- **THEN** `bash` runs the command

#### Scenario: Test command
- **WHEN** a test command uses `bash` syntax such as `[[ ]]`
- **THEN** the command runs without a syntax error

### Requirement: Each session has a temporary folder
Each implementer session and each reviewer session SHALL have its own temporary folder. The variable `TMPDIR` and the instructions of the agent MUST name it. A resumed session MUST get the same folder.

#### Scenario: Two sessions
- **WHEN** a batch has an implementer and a reviewer
- **THEN** each one has a different temporary folder

#### Scenario: Resumed session
- **WHEN** a run waits for an answer and then continues with the same implementer session
- **THEN** the session has the same path as before, and the folder exists

#### Scenario: Approved batch
- **WHEN** a batch commits
- **THEN** the workflow removes the temporary folders of its sessions

### Requirement: Permitted folders for a delete
A guard SHALL check each `rm`, `rmdir`, `unlink`, `find` with a delete and `git clean` of an agent before it runs. The implementer can delete in its temporary folder and in the worktree. The reviewer can delete only in its temporary folder.

#### Scenario: Delete in the temporary folder
- **WHEN** an agent runs `rm -rf "$TMPDIR/probe"`
- **THEN** the command runs

#### Scenario: Implementer deletes in the worktree
- **WHEN** the implementer runs `rm src/old.ts` in the worktree
- **THEN** the command runs

#### Scenario: Reviewer deletes in the worktree
- **WHEN** the reviewer runs `rm src/old.ts` in the worktree
- **THEN** the guard denies the command

#### Scenario: Shared temporary folder
- **WHEN** an agent runs `rm -f /tmp/wfr-*`
- **THEN** the guard denies the command, and the files stay

### Requirement: The guard denies what it cannot prove
The guard SHALL resolve each path of a delete, also `..` and symbolic links. It MUST deny a delete with a path that it cannot resolve, and a delete of the worktree folder itself or of its `.git` file. The denial MUST name the permitted folders.

#### Scenario: Path leaves the folder
- **WHEN** an agent runs a delete with `$TMPDIR/../other`
- **THEN** the guard denies the command

#### Scenario: Symbolic link
- **WHEN** a folder in the temporary folder is a symbolic link to a folder outside, and an agent deletes a file through it
- **THEN** the guard denies the command

#### Scenario: Unknown variable
- **WHEN** an agent runs `rm -rf "$SOME_FOLDER"` and the guard does not know the value
- **THEN** the guard denies the command, and the message names the permitted folders

#### Scenario: Git file of the worktree
- **WHEN** the implementer runs `rm .git` in the worktree
- **THEN** the guard denies the command

#### Scenario: Command without a delete
- **WHEN** an agent runs `docker run --rm image`
- **THEN** the command runs
