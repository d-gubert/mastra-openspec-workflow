# Spec Delta

## Purpose

Defines how the user overrides a rule that the workflow applies to a verdict, so that a run can continue when the rule does not fit the case and each exception stays on record.

## ADDED Requirements

### Requirement: The user can override three rules
The workflow SHALL let the user override these rules, and no others:
- `fix-suggestion`: a SUGGESTION alone does not start a fix round.
- `commit-failed-check`: a batch does not commit while a check of the review fails.
- `defer-critical`: a CRITICAL finding cannot get the route `gap`, `task` or `project`.

#### Scenario: Fix for a suggestion
- **WHEN** the only finding is a SUGGESTION, and the user overrides `fix-suggestion` and asks for the fix
- **THEN** the workflow accepts the verdict `fix`, and the implementer gets the fix

#### Scenario: Commit with a failed check
- **WHEN** a check of the review fails, no finding has the route `fix`, and the user overrides `commit-failed-check`
- **THEN** the workflow accepts the verdict `commit`

#### Scenario: Critical finding becomes a gap
- **WHEN** the user overrides `defer-critical` and asks for a gap for a CRITICAL finding
- **THEN** the workflow accepts the route `gap` for that finding

#### Scenario: No override
- **WHEN** the user gave no override and a verdict breaks one of the three rules
- **THEN** the workflow sends the verdict back to the arbiter

### Requirement: The other rules stay fixed
An override MUST NOT change a rule that is not in the list. A verdict with an override SHALL still pass all other checks.

#### Scenario: Missing gap entry
- **WHEN** the user overrides `defer-critical`, and the verdict has the route `gap` without a gap entry
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Other rule
- **WHEN** the user overrides `fix-suggestion`, and the verdict is `commit` while a check fails
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Failed test command
- **WHEN** a test command of the settings fails
- **THEN** the batch does not reach the arbiter, and no override lets it commit

#### Scenario: Critical finding with the route amend
- **WHEN** the user overrides `defer-critical`, and the arbiter gives a CRITICAL finding the route `amend`
- **THEN** the workflow sends the verdict back to the arbiter

### Requirement: An override is an explicit choice
The user SHALL give an override as a separate value beside the text, on the command line or in Studio. One answer can have more than one override. The workflow MUST NOT read an override out of the text. An answer with an override MUST have a text, which is the instruction for the arbiter and the reason on record.

#### Scenario: Text only
- **WHEN** the user answers "I override the rules" without an override value
- **THEN** all rules still apply to the next verdict

#### Scenario: Two overrides
- **WHEN** the user gives `fix-suggestion` and `defer-critical` in one answer
- **THEN** both apply to the next verdict

#### Scenario: Override without a text
- **WHEN** the user gives an override and an empty text
- **THEN** no agent starts, and the run waits with the same question

#### Scenario: Unknown name on the command line
- **WHEN** the user gives a name that is not in the list
- **THEN** the command shows the usage, and the run still waits

### Requirement: The question lists the possible overrides
Each question whose answer goes to the arbiter SHALL list each rule that the user can override for the current review. It MUST name the findings or the checks that the rule applies to, and how to give the override. A rule that applies to nothing in the review MUST NOT be in the list.

#### Scenario: Suggestion with a failed check
- **WHEN** the arbiter stops on a review with a SUGGESTION and a failed check
- **THEN** the question lists `fix-suggestion` with the finding and `commit-failed-check` with the check, and it does not list `defer-critical`

#### Scenario: Arbiter breaks a rule three times
- **WHEN** the run stops because the arbiter gave three verdicts that break the rules
- **THEN** the question lists the possible overrides

#### Scenario: Nothing to override
- **WHEN** the review has no SUGGESTION, no CRITICAL finding and no failed check
- **THEN** the question has no list of overrides

### Requirement: An override that the question does not list is refused
If the user gives an override that the question does not list, no agent SHALL start. The run MUST wait with the same question and name the refused override.

#### Scenario: Checkpoint
- **WHEN** the user gives `fix-suggestion` at a checkpoint
- **THEN** the run waits at the checkpoint, and the question says that it accepts no override

#### Scenario: Rule without a target
- **WHEN** the user gives `defer-critical`, and the review has no CRITICAL finding
- **THEN** the run waits, and the question names the refused override

### Requirement: An override applies to one review
An override SHALL apply to each verdict on the review that the question is about. It MUST end when a new review of the batch starts, and it MUST NOT apply to another batch.

#### Scenario: Second question on the same review
- **WHEN** the user gives an override, and the arbiter stops again with a question on the same review
- **THEN** the override still applies to the verdict after the next answer

#### Scenario: Review after the fix
- **WHEN** a fix round after an override ends, and the new review has another SUGGESTION alone
- **THEN** the rule applies again

#### Scenario: Changed document
- **WHEN** the user changes a document and gives an override in the same wait
- **THEN** the review runs again, and the override does not apply to the new review

### Requirement: The arbiter knows the override
The workflow SHALL tell the arbiter which rules the user overrode, with the findings or checks and the text of the user. An override permits a verdict and does not select one.

#### Scenario: Arbiter follows the text
- **WHEN** the review has two SUGGESTION findings, and the user overrides `fix-suggestion` with the text "fix 11-1 only"
- **THEN** the arbiter gets the override and the text, and it can give 11-1 the route `fix` and the other finding the route `gap`

### Requirement: Overrides are on record
The records of the batch SHALL hold each override with its answer. The run report SHALL have a section "Overridden rules" with each override that an accepted verdict of an approved batch needed: the section, the rule, the finding or the check, and the text of the user.

#### Scenario: Used override
- **WHEN** a batch commits after the user overrode `commit-failed-check`
- **THEN** the report shows the section, the rule, the failed check and the text of the user

#### Scenario: Fix round
- **WHEN** an override started a fix round and the batch commits in a later round
- **THEN** the report shows that override

#### Scenario: Unused override
- **WHEN** the user gave an override, and no accepted verdict needed it
- **THEN** `answers.json` has the override, and the report section does not list it

#### Scenario: No override
- **WHEN** no approved batch needed an override
- **THEN** the section has the text "None."

#### Scenario: Old record
- **WHEN** a change has records from before this change
- **THEN** a new run continues after them, and the report renders

### Requirement: The final review knows the excused checks
The final review SHALL get each failed check that an earlier batch committed with `commit-failed-check`. The reviewer MUST NOT report such a check again.

#### Scenario: Final review after such a commit
- **WHEN** section 2 committed with a failed check, and the final review starts
- **THEN** the reviewer gets the check and the text of the user as decided, and that check does not prevent the approval of the change
