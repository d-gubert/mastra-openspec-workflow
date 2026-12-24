## ADDED Requirements

### Requirement: Greet a person

The library SHALL export `greet(name)` from `src/greet.js`, and it SHALL return `Hello, <name>!` with the spaces around the name removed.

#### Scenario: Normal name

- **WHEN** a caller calls `greet("Ada")`
- **THEN** it returns `Hello, Ada!`

#### Scenario: Name with spaces around it

- **WHEN** a caller calls `greet("  Ada ")`
- **THEN** it returns `Hello, Ada!`

#### Scenario: Empty name

- **WHEN** a caller calls `greet("   ")`
- **THEN** it throws a `TypeError`

### Requirement: Count greetings

The library SHALL export `createCounter()` from `src/counter.js`. The counter SHALL have `greet(name)`, which returns the greeting, and `count`, which is the number of greetings that succeeded.

#### Scenario: Two greetings

- **WHEN** a caller greets two people with one counter
- **THEN** `count` is 2

#### Scenario: Failed greeting

- **WHEN** a caller greets an empty name with a new counter
- **THEN** the call throws a `TypeError` and `count` is 0
