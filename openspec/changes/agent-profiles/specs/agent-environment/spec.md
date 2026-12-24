# Spec Delta

## MODIFIED Requirements

### Requirement: Clean environment
The agents and the commands that the workflow runs SHALL NOT get the variables `NODE_ENV` and `PORT`, or a variable of the Claude sign-in or of a parent Claude session. The profile of an agent decides its variable for the Claude configuration folder. Without a selected profile, the agents keep that variable.

#### Scenario: Start from the development server
- **WHEN** the workflow runs in a process with `NODE_ENV=production` and `PORT=4111`
- **THEN** a test command, a setup command and the shell of an agent see neither variable

#### Scenario: Command sets its own value
- **WHEN** a test command is `NODE_ENV=test yarn test`
- **THEN** the command runs with `NODE_ENV=test`

#### Scenario: Selected folder
- **WHEN** a role has the path of a configuration folder as its profile
- **THEN** the variable of that agent names this folder, whatever value the workflow process has

#### Scenario: Main profile
- **WHEN** a role has the profile `main`
- **THEN** that agent does not get the variable
