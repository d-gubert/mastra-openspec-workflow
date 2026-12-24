# Design

## Decisions

### D1: No dependency

Use plain ES modules and `node:test`. Run the tests with `npm test`.

### D2: Errors are exceptions

`greet` throws a `TypeError` for an invalid name. It never returns an error value.

### D3: One file for one function

`src/greet.js` holds `greet`. `src/counter.js` holds `createCounter`. A test file has the same name in `test/`.
