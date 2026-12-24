# review-decisions Specification

## Purpose

Defines how reported differences, skipped checks and wrong documents get an explicit decision, so that nothing disappears between the implementer, the reviewer and the arbiter.

## Requirements

### Requirement: Each reported difference gets a state
The workflow SHALL give each difference that the implementer reports an ID that is unique in the change. The review MUST give each open difference exactly one state, `raised`, `accepted` or `deferred`, with a reason.

#### Scenario: Missing state
- **WHEN** the implementer reported two differences and the review has a state for one
- **THEN** the workflow sends the review back to the reviewer with the ID of the other one

#### Scenario: Difference of a fix round
- **WHEN** the implementer reports a new difference in round 2
- **THEN** the review of round 2 must give it a state, and the differences that already have a state keep it

#### Scenario: Documents changed
- **WHEN** the user edits a document of the change while a batch waits
- **THEN** the next review must give each difference of that batch a state again

### Requirement: A contradiction goes to the arbiter
The reviewer SHALL give the state `raised` to each difference that contradicts the spec, the proposal, the design or a task text. A difference that the reviewer raises MUST name a finding, and that finding MUST name each kind of document that the work contradicts.

#### Scenario: Difference contradicts a task text
- **WHEN** the implementer uses another method than the one in the task text
- **THEN** the reviewer raises the difference with a finding that names the task text, and the arbiter decides on the finding

#### Scenario: Raised without a finding
- **WHEN** a difference has the state `raised` and names no finding of the review
- **THEN** the workflow sends the review back to the reviewer

#### Scenario: Two documents
- **WHEN** the work contradicts the design and a task text
- **THEN** the finding names both kinds of document

#### Scenario: No contradiction
- **WHEN** a difference contradicts no document
- **THEN** the reviewer can give it the state `accepted` with a reason, and the arbiter does not decide on it

### Requirement: The arbiter decides each deferral
The reviewer SHALL give the state `deferred` only to a difference that contradicts no document and depends on work that does not exist yet. A deferred difference MUST name a finding, and its reason MUST name the missing work. The deferral is valid only when the arbiter links the finding to an open task of a later section.

#### Scenario: A later task brings the missing work
- **WHEN** the reviewer defers a difference in section 2, and task 4.1 brings the missing work
- **THEN** the arbiter links the finding to task 4.1, and the difference does not prevent the commit of section 2

#### Scenario: No later task
- **WHEN** the reviewer defers a difference, and no open task of a later section brings the missing work
- **THEN** the arbiter gives the finding another route in the same verdict, and the difference gets the state `raised`

#### Scenario: Wrong task
- **WHEN** the arbiter links the finding to a task that is done, does not exist or is not in a later section
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Deferred contradiction
- **WHEN** the reviewer defers a difference whose finding contradicts a document
- **THEN** the workflow sends the review back to the reviewer

### Requirement: A deferred difference comes back with its task
The review of the batch that holds the linked task SHALL get the deferred difference and give it the state `raised` or `accepted`. The final review SHALL get each difference that is still deferred. Neither review can defer such a difference again, and the final review MUST NOT use the state `deferred`.

#### Scenario: Review of the linked task
- **WHEN** the arbiter linked a difference of section 2 to task 4.1, and the review of section 4 starts
- **THEN** the reviewer gets the difference with its ID and its text, and gives it the state `raised` or `accepted`

#### Scenario: Second deferral
- **WHEN** the review of section 4 defers that difference again
- **THEN** the workflow sends the review back to the reviewer

#### Scenario: The linked task is gone
- **WHEN** the user removes task 4.1 from `tasks.md` before its batch
- **THEN** the final review gets the difference

#### Scenario: Final review defers
- **WHEN** the final review gives a difference the state `deferred`
- **THEN** the workflow sends the review back to the reviewer

### Requirement: The user decides on each unverified check
When the reviewer cannot do a check, the run SHALL ask the user for one decision on that check: `waive`, `gap`, `project` or `run`. The user can add a reason as free text. The workflow MUST NOT read a decision out of the text.

#### Scenario: Decision with a reason
- **WHEN** the reviewer cannot build an image, and the user answers with `waive` and the reason "the CI builds it"
- **THEN** the run continues, and the records hold the decision and the reason

#### Scenario: Text without a decision
- **WHEN** the user answers such a question with text and no decision
- **THEN** the run waits again with the same question, and it names the four decisions

#### Scenario: Two unverified checks
- **WHEN** the reviewer cannot do two checks
- **THEN** the run asks for a decision on each one, and no agent starts before both have one

#### Scenario: User wants the check
- **WHEN** the user answers with `run`
- **THEN** the reviewer tries the check again with the text of the user, and the check cannot have the result `skipped` on the basis of that answer

### Requirement: Only a decision of the user can skip a check
The review SHALL accept the result `skipped` for a check only when the user decided `waive`, `gap` or `project` for it in the same batch. A skipped check MUST name that answer. A check that did not run MUST NOT have the result `pass`.

#### Scenario: User excuses a check
- **WHEN** the user decided `waive`, `gap` or `project` for a check
- **THEN** the next review has the check with the result `skipped` and the ID of the answer

#### Scenario: Reviewer skips alone
- **WHEN** the review has a skipped check and the batch has no such answer, or the answer has the decision `run`
- **THEN** the workflow sends the review back to the reviewer

### Requirement: A skipped check follows the decision of the user
After `gap` or `project`, the skipped check SHALL have a finding with the severity WARNING, and the arbiter MUST give this finding the route that the user chose. After `waive`, the check SHALL have no finding. A skipped check that follows these rules does not prevent the commit.

#### Scenario: Decision waive
- **WHEN** the user decided `waive`
- **THEN** the batch can commit without a gap and without a project task for the check, and the report lists the check

#### Scenario: Decision gap
- **WHEN** the user decided `gap` and the batch commits
- **THEN** `gaps.md` has an entry for the check

#### Scenario: Decision project
- **WHEN** the user decided `project` and the batch commits
- **THEN** the report has a project task for the check

#### Scenario: Wrong route
- **WHEN** the user decided `gap`, and the arbiter gives the finding the route `project` or `reject`
- **THEN** the workflow sends the verdict back to the arbiter

### Requirement: The arbiter can amend the design or a task text
The arbiter SHALL be able to give the route `amend` to a finding when the work is right and the design or a task text is wrong. The finding MUST have at least one amendment for each document that it contradicts. Each amendment MUST quote the old statement and give the new statement, a reason and evidence that the document is wrong.

#### Scenario: Library does not match the task text
- **WHEN** a task text names a field that the installed library does not have, and the finding proves it
- **THEN** the arbiter can amend the task text, and no fix round starts for that finding

#### Scenario: Design and task text are both wrong
- **WHEN** a finding contradicts the design and a task text, and both are wrong
- **THEN** the arbiter amends both in one verdict, and each one gets its own entry in "Corrections"

#### Scenario: One document is missing
- **WHEN** a finding contradicts the design and a task text, and the verdict amends only the design
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: No evidence
- **WHEN** an amendment has no evidence, or its old statement is not in the named document
- **THEN** the workflow sends the verdict back to the arbiter

### Requirement: Limits of the route amend
The workflow MUST reject the route `amend` for a CRITICAL finding, for a finding that does not contradict the design or a task text, and for a finding that also contradicts a spec or the proposal.

#### Scenario: Critical finding
- **WHEN** the arbiter gives a CRITICAL finding the route `amend`
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Finding contradicts a spec
- **WHEN** the arbiter gives the route `amend` to a finding that contradicts a spec, alone or together with the design
- **THEN** the workflow sends the verdict back to the arbiter

### Requirement: Corrections stay beside the original text
The commit of a batch SHALL add each amendment to the section "Corrections" of `design.md` and keep the original text of every document. The agents of later batches MUST treat a correction as valid in place of the old statement.

#### Scenario: Commit with an amendment
- **WHEN** a batch with an amendment commits
- **THEN** `design.md` has an entry with the finding ID, the document, the old statement, the new statement, the reason and the evidence
- **AND** the amended statement is still in its document

#### Scenario: Change without a design
- **WHEN** a batch with an amendment commits and the change has no `design.md`
- **THEN** the workflow creates `design.md` with the section "Corrections"

### Requirement: A wrong spec or proposal stops the run
When a spec or the proposal is wrong, the arbiter SHALL stop the run with a question that names the document and the findings. No agent and no step of the workflow can change a spec or the proposal.

#### Scenario: Wrong spec
- **WHEN** a finding shows that a spec contradicts itself
- **THEN** the run waits with a question that names the spec and the finding

#### Scenario: User corrects the spec
- **WHEN** the user corrects the spec and answers
- **THEN** the review runs again with the corrected spec

### Requirement: The code commit message follows the code
A commit verdict SHALL have a message for the code commit when the batch changed the code. The message MUST be empty when the batch did not change the code.

#### Scenario: No code change
- **WHEN** a batch only runs checks and changes no file
- **THEN** the verdict has no message for the code commit, and the workflow makes only the store commit

#### Scenario: Message without a change
- **WHEN** the arbiter writes a message for a batch that changed no file
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Change without a message
- **WHEN** the batch changed a file and the commit verdict has no message for the code commit
- **THEN** the workflow sends the verdict back to the arbiter
