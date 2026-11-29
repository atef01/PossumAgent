# Contributing to PossumAgent

Thank you for contributing! PossumAgent is a shared home for AI agent skills, instructions, documentation, and knowledge. This guide covers how to get started and contribute.

## Prerequisites

- Node.js >=18
- npm (bundled with Node.js)

## Setup

```bash
# Clone the repository
git clone https://github.com/atef01/PossumAgent.git
cd PossumAgent

# Install dependencies (if any)
npm install

# Verify the CLI syntax
node --check bin/cli.js

# Run the test suite
npm test
```

## Project Structure

| Path | Purpose |
|------|---------|
| `bin/cli.js` | Single-file CLI entry point (the `possumagent` command) |
| `templates/packs/` | Starter content packs (api, data, example, webapp) |
| `assets/` | Static assets (header image) |
| `test/helpers/` | Reusable test infrastructure (env, spawn, filesystem) |
| `test/regression/` | CLI regression tests |
| `test/smoke.test.js` | Smoke tests for read-only commands |
| `package.json` | Package metadata, bin entry, test scripts |
| `README.md` | User documentation |

## Running Tests

| Command | What it runs |
|---------|--------------|
| `npm test` | Full test suite (all `test/**/*.test.js`) |
| `npm run test:regression` | Regression tests only (`test/regression/*.test.js`) |
| `node --check bin/cli.js` | CLI syntax validation |

Tests use Node.js built-in `node:test` and spawn `bin/cli.js` as a real child process against temporary project directories. No external dependencies are required.

## Contribution Workflow

1. **Fork** the repository and create a feature branch from `main`.
2. **Make your changes** following the existing code style in `bin/cli.js`.
3. **Add or update tests** for any new behavior under `test/regression/`.
4. **Run all tests** (`npm test`) and ensure they pass.
5. **Run syntax check** (`node --check bin/cli.js`).
6. **Commit** with a conventional commit message (see below).
7. **Open a pull request** against `main`.

## Commit Conventions

Use conventional commit prefixes:

| Prefix | Use for |
|--------|---------|
| `feat:` | New user-facing feature |
| `fix:` | Bug fix |
| `docs:` | Documentation changes |
| `test:` | Adding or updating tests |
| `chore:` | Maintenance, release, tooling |

Example: `feat: add pack remove command`

## Expectations

### Tests
- Every new CLI command or behavior change should include regression tests.
- Tests must be deterministic and use temporary directories (never modify the actual repository or user projects).
- Avoid brittle assertions on exact timestamps or terminal formatting.

### Backward Compatibility
- `.possum-agent.json` and `.possum-agent-backup/` internal paths must remain stable.
- Do not remove existing CLI flags or commands.
- New features should be additive and not break existing projects.

### No External Dependencies
PossumAgent intentionally has zero runtime dependencies. Do not add npm packages unless absolutely justified.

## Questions

Open an issue on GitHub for questions, bug reports, or feature requests.
