# change-validation Specification

## Purpose

Makes sure that a run works only with an OpenSpec change that passes strict validation, at the start and after each edit of the user.

## Requirements

### Requirement: Validation is the first step
The workflow SHALL validate the change with `openspec validate --strict`, with the store and the change name of the input, before any other step. A failure MUST end the run with the status failed and the output of the validation.

#### Scenario: Invalid change
- **WHEN** a user starts a run for a change that fails strict validation
- **THEN** the run ends with the status failed, and the error holds the output of the validation
- **AND** the workflow created no worktree, no branch and no run record

#### Scenario: Unknown change
- **WHEN** a user starts a run with a change name that the store does not have
- **THEN** the run ends with the status failed before the prepare step

#### Scenario: Valid change
- **WHEN** a user starts a run for a change that passes strict validation
- **THEN** the prepare step starts

### Requirement: Validation after an edit of the user
When the user answers a question and a document of the change is different from its state before the question, the workflow SHALL validate the change again. An invalid change MUST keep the run in the waiting state.

#### Scenario: Invalid edit
- **WHEN** the user edits a spec while the run waits, the edit fails strict validation, and the user answers
- **THEN** the run waits again, and its question starts with the output of the validation
- **AND** no agent starts

#### Scenario: Corrected edit
- **WHEN** the user corrects the invalid document and answers again
- **THEN** the run continues

### Requirement: Validation before each commit
The workflow SHALL validate the change with its own edits before it makes the commits of a batch. A failure MUST restore the documents and stop the run with a question.

#### Scenario: Edit of the workflow fails validation
- **WHEN** the ticked tasks, the gaps or the corrections of a batch make the change invalid
- **THEN** the workflow restores the documents, makes no commit and asks the user
