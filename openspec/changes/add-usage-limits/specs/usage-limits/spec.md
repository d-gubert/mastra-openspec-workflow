# Spec Delta

## Purpose

Defines how the user limits the share of the Claude usage windows that a run can reach, and how a run that stopped at such a limit continues.

## ADDED Requirements

### Requirement: The settings set a ceiling for each usage window
The settings SHALL accept an optional ceiling for the 5-hour window and an optional ceiling for the weekly window. A ceiling MUST be a whole number from 1 to 100. It is a percentage of the window of the whole account, whoever caused the usage. A window without a ceiling MUST NOT stop the run.

#### Scenario: Usage from another session
- **WHEN** the ceiling of the 5-hour window is 80, the run used 10% and other sessions of the user used 70%
- **THEN** the run stops before the next agent turn

#### Scenario: One ceiling only
- **WHEN** only the 5-hour window has a ceiling and the weekly window is at 95%
- **THEN** the weekly window does not stop the run

#### Scenario: Invalid ceiling
- **WHEN** a ceiling is 0, 101 or 50.5
- **THEN** the run does not start, and the error names the setting

#### Scenario: No ceiling
- **WHEN** the settings have no ceiling
- **THEN** the workflow does not read the usage, and the run works as before

### Requirement: The workflow checks the usage before each agent turn
The workflow SHALL read the usage of the account that the agent uses before it gives a turn to the arbiter, the implementer or the reviewer. If a window is at or above its ceiling, the agent MUST NOT start, and the run MUST wait. The workflow MUST NOT interrupt a turn that already started.

#### Scenario: Below the ceiling
- **WHEN** the ceiling is 80 and the usage is 79%
- **THEN** the agent starts

#### Scenario: At the ceiling
- **WHEN** the ceiling is 80 and the usage is 80% before a review
- **THEN** the reviewer does not start, the run waits, and the work of the batch stays in the worktree

#### Scenario: Ceiling passed during a turn
- **WHEN** the usage goes from 75% to 90% during a turn of the implementer and the ceiling is 80
- **THEN** the implementer finishes its turn, the tests run, and the run stops before the review

#### Scenario: Ceiling before the first section
- **WHEN** the usage is above a ceiling when the user starts a run
- **THEN** the run waits before the arbiter picks a section

### Requirement: The stop shows the usage and the time
A run that stops at a ceiling SHALL show each reached window with its usage, its ceiling and its reset time. It MUST also show the time of the automatic continuation and how to continue earlier.

#### Scenario: Stop at the 5-hour window
- **WHEN** a run stops at 82% of the 5-hour window with the ceiling 80
- **THEN** the question shows 82%, 80%, the reset time, the time of the continuation and the command to continue now

### Requirement: The run continues after the reset
The workflow SHALL continue the stopped run automatically after all reached windows reset. The run MUST continue at the same step. The usage check MUST run again first. The plan to continue MUST survive the end of the workflow process.

#### Scenario: Reset
- **WHEN** the 5-hour window resets and the usage is below the ceiling
- **THEN** the run continues with the agent turn that it did not start, without an action of the user

#### Scenario: Both windows
- **WHEN** both windows are at their ceilings
- **THEN** the run continues after the later reset

#### Scenario: Still above the ceiling
- **WHEN** the run continues automatically and a window is again at its ceiling
- **THEN** the run stops again with a new time

#### Scenario: No process at the reset
- **WHEN** no workflow process runs at the planned time and the user starts Studio later
- **THEN** the run continues after the start of Studio

#### Scenario: Two processes
- **WHEN** Studio and the command line both run at the planned time
- **THEN** the run continues exactly once

#### Scenario: Unknown reset time
- **WHEN** a window is at its ceiling and its reset time is unknown
- **THEN** the run continues after 30 minutes, and the usage check runs again

### Requirement: The user can continue the run earlier
The user SHALL be able to continue the stopped run at any time without a text, in Studio and on the command line. The run MUST then ignore the ceiling of each window that stopped it, until that window resets. The other ceilings MUST still apply. The automatic continuation MUST NOT run again for that stop.

#### Scenario: Resume button
- **WHEN** the user clicks the Resume button in Studio with an empty form
- **THEN** the run continues at once with the agent turn that it did not start

#### Scenario: Command
- **WHEN** the user runs the command `continue` with the ID of the run
- **THEN** the run continues at once

#### Scenario: Later turns in the same window
- **WHEN** the user continued a run at 82% of the 5-hour window and the next turn starts at 85%, before the reset
- **THEN** the 5-hour window does not stop the run

#### Scenario: After the reset
- **WHEN** the user continued a run early, the window resets, and the usage reaches the ceiling again
- **THEN** the run stops again

#### Scenario: Other window
- **WHEN** the user continued a run after a stop at the 5-hour window and the weekly window reaches its ceiling
- **THEN** the run stops at the weekly window

#### Scenario: Other question
- **WHEN** the user runs the command `continue` for a run that waits for an answer
- **THEN** the run does not continue, and the command shows the question

### Requirement: An automatic continuation has the same checks as an answer
The workflow SHALL do the checks of an answer before an automatic continuation, such as the validation of changed documents. If a check fails, the run MUST wait for the user, show the problem, and plan no other automatic continuation.

#### Scenario: Invalid document at the reset
- **WHEN** the user makes a spec invalid during the wait and the planned time comes
- **THEN** no agent starts, and the run waits for the user with the validation error

### Requirement: The run does not work with unknown usage
If a ceiling is set and the workflow cannot read the usage, no agent SHALL start. At the start of a run, the run MUST fail before it creates a worktree or a branch. Later, the run MUST wait, try again automatically after 30 minutes, and let the user continue without the check for one hour.

#### Scenario: Account without usage windows
- **WHEN** the user starts a run with a ceiling and the account reports no usage windows
- **THEN** the run fails, the error names the setting, and there is no new worktree or branch

#### Scenario: Failure during a run
- **WHEN** the usage cannot be read before a review
- **THEN** the reviewer does not start, and the run waits with the cause

#### Scenario: Continue without the check
- **WHEN** the user continues that run
- **THEN** the agents work for one hour without a usage check, and then the check applies again

### Requirement: The command line follows a stopped run
After a stop at a ceiling, the command line SHALL stay open and follow the run until it ends or needs an answer, whichever process continues it. The exit code MUST then show that result. If the user ends the command, the planned continuation MUST stay.

#### Scenario: Run ends after the reset
- **WHEN** a run stops at a ceiling, continues after the reset and finishes
- **THEN** the command shows the result and exits with 0

#### Scenario: User continues in Studio
- **WHEN** the command line waits and the user clicks the Resume button in Studio
- **THEN** the command line continues to follow the run and shows its result

#### Scenario: User ends the command
- **WHEN** the user ends the command with Ctrl-C during the wait and Studio runs at the planned time
- **THEN** Studio continues the run
