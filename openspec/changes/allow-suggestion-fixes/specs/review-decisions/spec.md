# Spec Delta

## ADDED Requirements

### Requirement: A SUGGESTION alone can start a fix round
The workflow SHALL accept the verdict `fix` when each finding with the route `fix` is a SUGGESTION. The verdict MUST still pass all other checks. The round limit and the stop for a finding that comes back after a fix SHALL also apply to such a fix round.

#### Scenario: Suggestion with a failed check
- **WHEN** a review has one SUGGESTION and one failed check, and the arbiter gives the SUGGESTION the route `fix`
- **THEN** the workflow accepts the verdict `fix`, and the implementer gets the fix

#### Scenario: Commit with the failed check
- **WHEN** a review has one SUGGESTION and one failed check, and the verdict is `commit`
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Fix without an entry
- **WHEN** a SUGGESTION has the route `fix`, and the verdict has no fix for it
- **THEN** the workflow sends the verdict back to the arbiter

#### Scenario: Suggestion comes back
- **WHEN** a fix round for a SUGGESTION ends, and the arbiter gives the same finding the route `fix` again
- **THEN** the run stops with a question that names the finding

#### Scenario: Last round
- **WHEN** the batch is at the round limit, and the arbiter gives a new SUGGESTION the route `fix`
- **THEN** the run stops with a question that names the finding

#### Scenario: Final review
- **WHEN** the final review has only a SUGGESTION and a failed check, and the arbiter gives the SUGGESTION the route `fix`
- **THEN** a fix round of the final review starts

### Requirement: The arbiter fixes a SUGGESTION only for a reason
The instructions of the arbiter SHALL permit the route `fix` for a SUGGESTION only in these cases:
- A failed check depends on the finding.
- The user asks for the fix in an answer.
- Another finding, not a SUGGESTION, needs a fix in the same verdict.

In all other cases, the instructions SHALL keep `gap` as the default, and `task` and `project` with their conditions.

#### Scenario: A failed check depends on the finding
- **WHEN** a check fails, and it can pass only after the fix of a SUGGESTION
- **THEN** the arbiter gives the finding the route `fix` and does not ask the user first

#### Scenario: The user asks for the fix
- **WHEN** the user answers a question of the batch with "fix 11-1", and 11-1 is a SUGGESTION
- **THEN** the arbiter gives 11-1 the route `fix`, and the user needs no other option or field

#### Scenario: Another finding needs a fix
- **WHEN** a review has a CRITICAL finding with the route `fix` and a SUGGESTION
- **THEN** the arbiter can give the SUGGESTION the route `fix` in the same verdict

#### Scenario: No reason for a fix
- **WHEN** a review has only a SUGGESTION, each check passes, and the user did not ask for a fix
- **THEN** the arbiter gives the finding the route `gap`, or `task` or `project` when their conditions hold, and no fix round starts
