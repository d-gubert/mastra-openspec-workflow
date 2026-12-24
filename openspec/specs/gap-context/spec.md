# gap-context Specification

## Purpose

Gives the agents of a batch the documented gaps of earlier sections, so that they neither repeat a decided discussion nor miss a gap that matters again.

## Requirements

### Requirement: The arbiter selects the gaps of a batch
When the arbiter picks a section and `gaps.md` has entries, the arbiter SHALL select the gaps that matter for the tasks of that section, each with a reason. The workflow MUST reject a gap ID that `gaps.md` does not have.

#### Scenario: Relevant gap
- **WHEN** `gaps.md` has the gaps 1-1 and 1-2, and only 1-2 matters for section 2
- **THEN** the pick of section 2 holds the gap 1-2 with a reason

#### Scenario: Unknown gap
- **WHEN** the arbiter selects a gap ID that `gaps.md` does not have
- **THEN** the workflow sends the answer back to the arbiter with that problem

#### Scenario: No gaps
- **WHEN** the change has no `gaps.md`
- **THEN** the selection is empty and the batch starts

### Requirement: The agents get the selected gaps
The workflow SHALL give the implementer and the reviewer the full text of each selected gap in every round of the batch.

#### Scenario: Batch with a selected gap
- **WHEN** a batch starts with the selected gap 1-2
- **THEN** the work order and the review request both hold the ID, the limit, the reason and the "Look again" condition of 1-2

### Requirement: The final review gets all gaps
The final review SHALL get every gap in `gaps.md`, without a selection.

#### Scenario: Final review
- **WHEN** the final review starts and `gaps.md` has three gaps
- **THEN** the reviewer gets all three

### Requirement: A gap comes back when its condition is true
The agents SHALL treat a gap that they get as decided. The reviewer MUST report a new finding that names the gap when its "Look again" condition is true for the reviewed work.

#### Scenario: Condition is false
- **WHEN** the reviewer sees the limit of a gap, and its "Look again" condition is false
- **THEN** the review has no finding about that limit

#### Scenario: Condition is true
- **WHEN** the reviewed tasks make the "Look again" condition of the gap 1-2 true
- **THEN** the review has a finding with a new ID that names the gap 1-2

### Requirement: The selection is on record
The workflow SHALL save the selected gaps and the reason of each one in the record of the batch before the implementer starts.

#### Scenario: Look at the selection later
- **WHEN** a user opens the record of a batch
- **THEN** the record shows the ID and the reason of each selected gap, or an empty list
