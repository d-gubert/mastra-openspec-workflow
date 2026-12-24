# run-records Specification

## Purpose

Keeps the questions, the answers and the decisions of a run in the change folder, and shows in the run report each result that a person must know about.

## Requirements

### Requirement: Questions and answers are on record
The workflow SHALL save each question of a run with the answer of the user, the time, the phase and the documents that changed while the run waited. For an unverified check, it SHALL also save the check and the decision of the user. It MUST save the answer before an agent can use it.

#### Scenario: Answer inside a batch
- **WHEN** the run asks a question during a review and the user answers
- **THEN** the records of that batch hold the question and the full answer

#### Scenario: Answer at a checkpoint
- **WHEN** the user answers at the checkpoint after section 2
- **THEN** the records of the batch of section 2 hold the question and the answer

#### Scenario: More than one question
- **WHEN** a batch asks two questions
- **THEN** the records hold both in their order, each with its own ID

### Requirement: The reviewer gets the answers of the batch
The workflow SHALL give the reviewer all saved questions and answers of the batch in each review. The final review SHALL also get the skipped checks of all batches.

#### Scenario: Second round after an answer
- **WHEN** the user answered a question in round 1 and a fix starts round 2
- **THEN** the review of round 2 gets that question and that answer

### Requirement: The report shows the document changes
The run report SHALL have a section "Document changes". It MUST list each amendment and each stop for a wrong spec or a wrong proposal in the approved batches.

#### Scenario: Amendment
- **WHEN** a batch with an amendment commits
- **THEN** the report shows the finding ID, the document, the old statement, the new statement, the reason and the evidence

#### Scenario: Stop with a change
- **WHEN** a run stopped for a wrong spec, the user changed that spec, and the batch commits
- **THEN** the report shows the finding ID, the question, the answer and the name of each changed document

#### Scenario: Stop without a change
- **WHEN** a run stopped for a wrong spec, and the user answered without an edit
- **THEN** the report shows the question and the answer with the text "no document changed"

#### Scenario: Edit without such a stop
- **WHEN** the user edits a spec or the proposal while the run waits for another reason
- **THEN** the report shows the question, the answer and the name of the document

#### Scenario: No change
- **WHEN** no batch has an amendment, such a stop or such an edit
- **THEN** the section has the text "None."

### Requirement: The report shows the accepted differences
The run report SHALL list each accepted difference with its ID, its section, its text and the reason of the reviewer.

#### Scenario: Accepted difference
- **WHEN** the reviewer accepts a difference in section 1 and the batch commits
- **THEN** the report has a row for that difference

### Requirement: The report shows the skipped checks
The run report SHALL list each skipped check with its section, the decision and the reason of the user, and the gap or the project task that it became.

#### Scenario: Check became a gap or a project task
- **WHEN** a batch with a skipped check commits after the decision `gap` or `project`
- **THEN** the report shows the check, the decision, the reason and the ID of its finding

#### Scenario: Waived check
- **WHEN** a batch with a skipped check commits after the decision `waive`
- **THEN** the report shows the check, the decision and the reason, and no finding

#### Scenario: No reason
- **WHEN** the user gave a decision without a reason
- **THEN** the report shows the decision with the text "no reason given"

### Requirement: Records of earlier runs stay valid
The workflow SHALL read the approved batches of runs from before this change.

#### Scenario: Old record
- **WHEN** a change has an `approved.json` without the new fields
- **THEN** a new run continues after that batch, and the report renders
