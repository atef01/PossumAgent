<div align="center">
  <img src="./assets/possumagent-header.jpeg" alt="PossumAgent — One home. Every agent." width="100%" />

  <p>
    <strong>One home. Every agent.</strong><br />
    <em>Shared intelligence.</em>
  </p>
</div>

# PossumAgent

PossumAgent is a shared home for the skills, instructions, documentation, and knowledge that AI coding agents (Claude Code, Cursor, Codex, Gemini CLI, GitHub Copilot, Kilo Code, and custom agents) use to work effectively in your projects.

Instead of each agent maintaining its own fragmented copy of rules and skills, PossumAgent keeps one shared folder — inside your project (`.agents/`) or in an external location — and links every agent to it. Edit files in one place; every agent reads from it.

PossumAgent also includes a per-project task ledger and a built-in MCP server, so an agent can save its work as small steps, mark each step done, and hand off to another agent mid-task. If an agent hits its usage limit, any other agent can read the ledger and continue exactly where it stopped.

## What it does

- Shares one set of skills, docs, prompts, rules, and MCP configuration across all your AI coding agents.
- Links (or copies) agent folders such as `.claude/skills`, `.cursor/skills`, `.cursor/rules`, `.gemini/skills` to the shared folder.
- Generates agent-specific instructions (`CLAUDE.md`, `GEMINI.md`, `AGENTS.md`, Cursor rules, Copilot instructions) from the shared content.
- Lets you import your existing agent content, add starter packs, and install skills from public or private sources.
- Provides a task ledger for step-by-step progress tracking and cross-agent handoff.
- Runs a built-in MCP server (`possumagent mcp`) so agents can manage tasks through JSON-RPC 2.0.

## Table of contents

1. [Supported AI coding agents](#supported-ai-coding-agents)
2. [Installation](#installation)
3. [Quick start](#quick-start)
4. [Importing your existing content](#importing-your-existing-content)
5. [CLI reference](#cli-reference)
6. [Available resources (starter packs)](#available-resources-starter-packs)
7. [Project structure](#project-structure)
8. [Safety](#safety)
9. [Token saving](#token-saving)
10. [Task ledger and handoff](#task-ledger-and-handoff)
11. [MCP server](#mcp-server)
12. [Configuration files and backup/restore](#configuration-files-and-backup-restore)
13. [Testing and contributing](#testing-and-contributing)
14. [License and links](#license-and-links)

## Supported AI coding agents

Out of the box, PossumAgent supports:

| Agent | Folder | Instructions file |
|-------|--------|-------------------|
| **Claude Code** | `.claude/` | `CLAUDE.md` |
| **Cursor** | `.cursor/skills`, `.cursor/rules` | Generated rules (`skill-<name>.mdc`) |
| **Codex** | `.codex/` | None (skills read from folder) |
| **Gemini CLI** | `.gemini/` | `GEMINI.md` |
| **GitHub Copilot** | `.github/` | `.github/copilot-instructions.md` |
| **Kilo Code** | `.kilo/` | None (reads `AGENTS.md` from project root) |

Custom agents can be registered with `possumagent add-agent <name> --dir=...` (see the CLI reference below).

No agent-specific integrations beyond the ones above are built in; anything else can be added as a custom agent.

## Installation

Requires Node.js >=20.

### Simplest: run without installing

Use `npx` to run PossumAgent directly in any project without installing anything:

```bash
npx possumagent init
```

### Global installation

Install the `possumagent` CLI globally so you can run it from any project:

```bash
npm install -g possumagent
possumagent init
```

### Local installation

Install PossumAgent as a project dependency:

```bash
npm install possumagent
npx possumagent init
```

> The public package name is `possumagent`. Existing on-disk configuration files such as `.possum-agent.json` and the `.possum-agent-backup/` directory keep their names for backward compatibility and are not renamed.

## Quick start

```bash
cd my-project
npx possumagent init
```

Or with a global install:

```bash
npm install -g possumagent
cd my-project
possumagent init
```

Or with a local install:

```bash
cd my-project
npm install possumagent
npx possumagent init
```

`init` walks you through, in order:

1. Where the shared folder lives (inside the project at `.agents/`, or an external folder).
2. Which agents to set up (claude, cursor, codex, gemini, copilot, kilo, or custom).
3. Link (symlink) or copy agent folders to the shared folder.
4. What to share: skills, docs, prompts, rules, MCP config.
5. Starter content: `example`, `empty`, `webapp`, `api`, `data`.
6. Whether to also use a global folder (project files override global ones).
7. Whether to import content your agents already have.

Skip any question with flags, or accept all defaults with `--yes`.

Example: set up Claude and Cursor with the webapp pack non-interactively:

```bash
possumagent init claude cursor --pack=webapp --yes
```

After setup, agent folders point at the shared folder, so skills and docs you add there are available to every configured agent.

## Importing your existing content

`init` automatically finds content your agents already have and asks which to copy into the shared folder:

- Agent folders such as `.claude/skills`, `.cursor/skills`, `.cursor/rules`, `.gemini/skills`.
- Your own project-level `docs/`, `skills/`, `prompts/`, `rules/` folders.
- Your existing `CLAUDE.md`, `GEMINI.md`, or `AGENTS.md`, which becomes the shared instructions file.

Selected items are copied to the shared folder; identical items are skipped. Agent folders are then replaced by links, and originals are moved to `.possum-agent-backup/` so nothing is lost.

## CLI reference

Run `possumagent` with no arguments for help. Every command accepts `--dry-run` to preview changes without making them.

### Setup

| Command | What it does |
|---------|--------------|
| `possumagent init [agents...]` | Guided setup (location, agents, link/copy, what to share, starter pack, layers) |
| `possumagent sync [agents...]` | Re-link everything using saved choices |
| `possumagent enable <agent...>` | Turn agents on |
| `possumagent disable <agent...>` | Turn agents off |
| `possumagent add-agent <name> --dir=.foo [--file=FOO.md] [--map=skills=skills,docs=docs] [--mcp=path]` | Register a custom agent |

### Content

| Command | What it does |
|---------|--------------|
| `possumagent migrate [--include-root]` | Copy existing skills/docs from agent folders (and your own `docs/`, `skills/`) into the shared folder |
| `possumagent import <folder> [--as=skills\|docs\|prompts\|rules] [--move] [--on-conflict=keep\|rename\|overwrite]` | Copy any folder or file you point at |
| `possumagent new-skill <name> [--global]` | Create a skill from a template |
| `possumagent list-skills [--available]` | Show skills and what can be installed |
| `possumagent install <skill\|kind/name>` | Add a skill |
| `possumagent remove <skill\|kind/name> [--yes]` | Delete a skill |
| `possumagent add <github:user/repo \| url \| path>` | Pull skills/docs from a repo |
| `possumagent update` | Refresh skills that came from sources |

### Pack management

| Command | What it does |
|---------|--------------|
| `possumagent pack list` | List available and installed starter packs |
| `possumagent pack add <name>` | Install a starter pack into the shared folder |
| `possumagent pack remove <name> [--yes]` | Remove an installed starter pack |

### Maintenance

| Command | What it does |
|---------|--------------|
| `possumagent doctor [--fix]` | Find broken links, invalid skills, and oversized files |
| `possumagent stats [--top=N]` | Estimate the token cost of `AGENTS.md`, skills, and docs |
| `possumagent index on\|off\|rebuild [--stats]` | Skill/doc index in `AGENTS.md` (on/off) or code index (rebuild/stats) |
| `possumagent uninstall [--restore]` | Remove links, keep shared files, optionally restore originals |
| `possumagent list` | Show agents, settings, and packs |

### Code search

| Command | What it does |
|---------|--------------|
| `possumagent find "<query>" [--top=8] [--ranges=3] [--json] [--include-tests]` | Find files relevant to a task; returns paths, line ranges, symbol labels |
| `possumagent keywords [--top=40]` | Show project-specific vocabulary (high-IDF terms in paths/symbols) |
| `possumagent glossary add <term> <alias...>` | Add aliases so `cart` also finds `basket` files |
| `possumagent glossary list` | List all term aliases |
| `possumagent glossary remove <term>` | Remove a term and its aliases |

### Task ledger

| Command | What it does |
|---------|--------------|
| `possumagent task new "<goal>" [--steps="a;b;c"]` | Create and activate a task (max 8 steps) |
| `possumagent task status` | Compact status of the active task |
| `possumagent task next` | Mark next todo step as doing, print it |
| `possumagent task done [--note="..."] [--agent=NAME]` | Finish current step, save agent/time/note/git, print next step |
| `possumagent task report [--full]` | Human-readable report of the active task |
| `possumagent task resume [--to=claude\|codex\|cursor\|gemini]` | Print a handoff prompt for another agent |
| `possumagent task list / close / abandon` | List tasks, mark active as done/abandoned |
| `possumagent task stats` | Token estimates for the active task |
| `possumagent task setup` | Add AGENTS.md task block and MCP server entry |
| `possumagent mcp` | Start the MCP server on stdin/stdout |

### Init flags

```
--local | --external[=PATH]      --agents=claude,cursor
--link | --copy                  --share=skills,docs,prompts,rules,mcp
--pack=example|empty|webapp|api|data
--layers | --no-layers           --migrate | --no-migrate | --include-root
--on-conflict=keep|rename|overwrite
--no-backup  --no-gitignore  --no-index  --yes
```

## Available resources

The package ships starter content under `templates/packs/`. Each pack contains `skills/` (folders with `SKILL.md`) and/or `docs/`:

| Pack | Skills | Docs |
|------|--------|------|
| `api` | `api-design`, `testing` | `api-guidelines.md` |
| `data` | `data-analysis` | `data-notes.md` |
| `example` | `example` | `README.md` |
| `webapp` | `frontend`, `testing` | `conventions.md` |

Choose a pack during `init` (`--pack=...`) or add one later with `possumagent pack add <name>`. Each skill is a folder containing a `SKILL.md` with a YAML front-matter header (`name`, `description`) followed by the skill body — steps and rules an agent should follow when the task matches.

## Project structure

```
possumagent/
├── bin/cli.js              # Node.js CLI entry point (the `possumagent` command)
├── bin/tasks.js            # Task ledger module
├── bin/mcp.js              # MCP server over stdio (JSON-RPC 2.0)
├── LICENSE                 # MIT License
├── README.md
├── assets/
│   └── possumagent-header.jpeg
├── package.json            # name: possumagent, bin: possumagent -> bin/cli.js
└── templates/packs/
    ├── api/
    │   ├── docs/api-guidelines.md
    │   └── skills/{api-design,testing}/SKILL.md
    ├── data/
    │   ├── docs/data-notes.md
    │   └── skills/data-analysis/SKILL.md
    ├── example/
    │   ├── docs/README.md
    │   └── skills/example/SKILL.md
    └── webapp/
        ├── docs/conventions.md
        └── skills/{frontend,testing}/SKILL.md
```

The published npm package contains `bin/`, `templates/`, `assets/`, `package.json`, `README.md`, and `LICENSE`.

## Safety

- Existing files are moved to `.possum-agent-backup/<time>/`, never deleted. `possumagent uninstall --restore` puts them back.
- `.gitignore` is updated automatically (backups always; links and config too for external or global setups).
- `.possum-agent-tasks/` is added to `.gitignore` automatically.
- Windows uses junctions (no admin). If links are blocked, PossumAgent copies instead; run `sync` after edits or use `watch`.

## Token saving

- **Index:** `AGENTS.md` gets a managed block listing each skill (name, one-line description, path) and each doc (title, path). Agents open a skill or doc only when the task matches, instead of reading everything. Refreshed on every `sync`. Turn it off with `possumagent index off`.
- **`stats`:** shows what is loaded every session (`AGENTS.md`) versus on demand (skills, docs), largest first. Tokens are estimated as characters divided by 4.
- **`doctor` warnings:** `AGENTS.md` over 500 words, an index over about 2,000 tokens, a skill over 1,500 words, a skill description over 200 characters, a doc over 3,000 words.

Writing habits that help: keep `AGENTS.md` to rules and pointers, write skills as short bullet steps, split big skills, put long reference text in `docs/`, and start a fresh agent session for each new task.

## Find the right files first (saves tokens)

PossumAgent includes a local, zero-dependency code search that builds a compact index of your project and returns only the files and line ranges you actually need to read.

### Before/after

**Before:** Agent reads entire files (thousands of lines) to understand the codebase.

**After:**
```bash
possumagent find "add variants to product catalog and inventory"
```
```
1. apps/backend/catalog/models.py  L45-85 Product; L120-150 Variant  [product, variant, inventory]
2. apps/backend/inventory/services.py  L30-60 allocate  [product, variant, inventory]

Terms used: product, variant, inventory
Reads ~180 lines instead of ~2,400 in these files.
```

### Commands

| Command | What it does |
|---------|--------------|
| `possumagent index [--rebuild] [--stats]` | Build or refresh the project index; `--stats` shows file/symbol counts |
| `possumagent find "<query>" [--top=8] [--ranges=3] [--json] [--include-tests]` | Find files relevant to a task; returns paths, line ranges, and symbol labels |
| `possumagent keywords [--top=40]` | Show the project's domain glossary (high-IDF terms seen in paths/symbols) |
| `possumagent glossary add <term> <alias...>` | Add aliases so `cart` also finds `basket` files |
| `possumagent glossary list` | List all aliases |
| `possumagent glossary remove <term>` | Remove a term and its aliases |

### How scoring works (5 lines)

1. Tokenize query, drop stopwords, stem; keep terms found in project vocabulary.
2. Score files by: path match (3×), symbol match (2×), text match (1×) × IDF weight.
3. Boost 1.5× per additional distinct specific term matched; require ≥1 specific term.
4. Down-weight tests/mocks/fixtures/dist 0.3× unless `--include-tests` or query mentions tests.
5. Small boost for files sharing a directory with other top results.

### Limitations

- Matches words, not meaning — regex-based symbol extraction is approximate.
- No semantic understanding; relies on term overlap.
- Binary files, lockfiles, minified files, `.env*`, secrets, and files >500 KB are never indexed.
- If a keyword is missing, add an alias: `possumagent glossary add cart basket`.

### Setup instructions (added to AGENTS.md by `task setup`)

> Before searching the codebase, run `possumagent find "<task>"` (or call `find_context`) and read only the listed line ranges.
>
> If a keyword is missing, add an alias: `possumagent glossary add <term> <alias>`.

## Task ledger and handoff

PossumAgent includes a per-project task ledger that lets an agent save its work as small steps, mark each step done, and hand off to another agent mid-task. If an agent hits its usage limit, any other agent can read the ledger and continue exactly where it stopped.

### Storage

Tasks live in `.possum-agent-tasks/` (one project, not the shared hub). One JSON file per task, plus a `current` pointer file for the active task. Git snapshots (branch + up to 8 changed files) are taken on every state change. Secrets in goals, titles, and notes are redacted before saving (patterns: `sk-...`, `ghp_...`, `AKIA...`, `xox?-...`, and `key/token/secret/password` assignments).

### Commands

| Command | What it does |
|---------|--------------|
| `possumagent task new "<goal>" [--steps="a;b;c"]` | Create and activate a task (max 8 steps, titles max 80 chars) |
| `possumagent task status` | Compact status (goal, progress, current step, remaining) |
| `possumagent task next` | Mark next todo step as doing, print it. If a step is already "doing", returns it with "Resumed from <agent>. Check git diff first." |
| `possumagent task done [--note="..."] [--agent=NAME]` | Finish current step, save agent/time/note/git snapshot, print next step (notes max 200 chars) |
| `possumagent task report [--full]` | Human-readable report with all steps, agents, times, notes, and git snapshots |
| `possumagent task resume [--to=claude\|codex\|cursor\|gemini]` | Print a ready-to-paste handoff prompt for another agent |
| `possumagent task list / close / abandon` | List tasks, mark active as done/abandoned |
| `possumagent task stats` | Token estimates for tool definitions, AGENTS.md block, replies, ledger |
| `possumagent task setup` | Add AGENTS.md task block and MCP server entry to `.agents/mcp.json` |
| `possumagent task setup --print-only` | Print setup snippets without writing anything |
| `possumagent task setup --dry-run` | Preview setup changes without making them |
| `possumagent mcp` | Start the MCP server on stdin/stdout |

All commands accept `--dry-run`.

### Corruption handling

If a task JSON file or the `current` pointer becomes corrupted, PossumAgent detects it and reports a clear error instead of silently failing:

- `task status`/`task report`/`task resume` return `Error: task ledger is corrupted (...). Fix or remove the corrupted file before continuing.`
- `task next`/`task done` exit with code 1 and print the same error.
- `task list` lists corrupt files as `[CORRUPT - corrupt]` while still showing valid tasks.

PossumAgent never silently deletes, overwrites, or automatically repairs corrupted files. Fix or remove the corrupted file manually, then continue.

### Task completion

When the last step of a task is marked done (`task done` or MCP `task_done`), the task's status is set to `"done"` and the active pointer is cleared. A following `task_plan` / `task new` will then succeed.

If an unfinished task is still active, `task_plan` returns an `isError` result: `"A task is already active (N/M done). Call task_status to continue it, or ask the user to run: possumagent task abandon"`.

### Tool errors

MCP tool failures return `isError` results in JSON-RPC 2.0 responses. CLI commands exit with code 1 and print `Error: <message>`.

### Token rules

1. Tool descriptions: one line each; `tools/list` payload under 1,500 characters.
2. `task_done` returns the next step — one tool call per step.
3. Replies are short plain text, never large JSON.
4. Notes capped at 200 chars; steps capped at 8; titles capped at 80.
5. `task status` and `task resume` output stay under ~250 words.
6. Every MCP call adds to `usage.calls` and `usage.replyChars` in the task file.
7. `possumagent task stats` prints estimated tokens (chars / 4).

### Example: Codex-to-Claude handoff

1. Codex runs `possumagent task new "implement checkout" --steps="cart;payment;receipt"` then `possumagent task next` and `possumagent task done --note "cart done"` twice.
2. Claude reads `possumagent task status` or calls MCP `task_status`, then runs `possumagent task resume --to=claude` to get a prompt that continues from step 3.
3. Claude checks the git diff before continuing the step marked "doing".

### Setup

### Setup

`possumagent task setup` appends a task ledger block to `AGENTS.md` between `<!-- possumagent:tasks:start -->` and `<!-- possumagent:tasks:end -->` markers (idempotent, never duplicates). It also adds a `possumagent` MCP server entry to project-level agent configuration:

- **`.gemini/settings.json`** — adds `mcpServers.possumagent` entry (merges with existing keys)
- **`.codex/config.toml`** — appends `[mcp_servers.possumagent]` table (Codex loads project MCP config only for trusted projects)
- **`.agents/mcp.json`** — adds `possumagent` entry to the hub MCP config shared with Claude Code and Cursor

For agents without MCP integration, run `possumagent task done --note "..."` after each step.

**Flags:** `--print-only` prints snippets without writing anything. `--dry-run` previews changes without making them.

The managed `AGENTS.md` block also includes:

> Before searching the codebase, run `possumagent find "<task>"` (or call `find_context`) and read only the listed line ranges.
>
> If a keyword is missing, add an alias: `possumagent glossary add <term> <alias>`.

### MCP one-liner for Codex

```
codex mcp add possumagent -- npx -y possumagent mcp
```

> The first run of `npx -y possumagent mcp` downloads the package and can exceed an agent's MCP startup timeout. If the server shows as failed, run `npm install -g possumagent` and use command `possumagent` with args `["mcp"]`.

## MCP server

`possumagent mcp` starts a stdio JSON-RPC 2.0 server with five tools:

| Tool | Description | Parameters |
|------|-------------|------------|
| `task_plan(goal, steps)` | Create and activate a task (max 8 steps, titles max 80 chars) | `goal` (string), `steps` (string[]) |
| `task_next()` | Return or start the current step ("Resumed from <agent>" if another agent stopped mid-step) | none |
| `task_done(note?)` | Finish current step, save agent/time/note/git snapshot, return next step (notes max 200 chars) | `note` (string, optional) |
| `task_status()` | Compact status (goal, done count, last 2 notes, current step, remaining titles max 5, changed files max 8) | none |
| `find_context(query)` | Find relevant files for a task; returns top files with line ranges and symbols | `query` (string) |

The calling agent is identified from the MCP client's `clientInfo.name`. Tool descriptions are one line each; the total `tools/list` payload is under 1,500 characters. Replies are short plain text, never large JSON. Every call increments `usage.calls` and `usage.replyChars` in the task file.

### Agent-specific MCP configuration

The project-level MCP entry added by `task setup` uses `command: "npx"`, `args: ["-y", "possumagent", "mcp"]`.

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.possumagent]
command = "npx"
args = ["-y", "possumagent", "mcp"]
```

**Gemini CLI** (`~/.gemini/settings.json`):

```json
{
  "mcpServers": {
    "possumagent": { "command": "npx", "args": ["-y", "possumagent", "mcp"] }
  }
}
```

**Kilo Code** (`~/.config/kilo/kilo.jsonc` or `.kilo/kilo.jsonc`): Kilo Code uses an `mcp` key (not `mcpServers`), and its config is JSONC (JSON with comments). PossumAgent does not automatically edit Kilo's config. Add the entry manually:

```jsonc
{
  "mcp": {
    "possumagent": {
      "type": "local",
      "command": ["npx", "-y", "possumagent", "mcp"],
      "enabled": true
    }
  }
}
```

Do not overwrite existing settings or other MCP servers. `possumagent task setup` prints copy-paste snippets for Codex, Gemini CLI, and Kilo Code; it never modifies global agent configuration files automatically.

## Configuration files and backup/restore

| File | Purpose |
|------|---------|
| `.possum-agent.json` | PossumAgent configuration (location, agents, link mode, shared items, packs, sources) |
| `.possum-agent-backup/<time>/` | Backups of files replaced during setup/sync |
| `.possum-agent-tasks/` | Task ledger files (one JSON per task + `current` pointer) |
| `.agents/` | Shared hub folder (default, project-local) |
| `.agents/mcp.json` | MCP server definitions shared with Claude Code and Cursor |
| `AGENTS.md` | Project instructions shared with all agents |

- Backups are created automatically when existing files are replaced. `possumagent uninstall --restore` restores them.
- `uninstall` removes agent links but keeps shared files; use `--restore` to also put originals back.
- Task ledger files are in `.possum-agent-tasks/`, which is separate from the shared hub and belongs to one project.

## Testing and contributing

Contributions are welcome. PossumAgent is a Node.js CLI — `bin/cli.js` is the entry point, `bin/tasks.js` is the task ledger module, and `bin/mcp.js` is the MCP server.

| Command | What it runs |
|---------|--------------|
| `npm test` | Full test suite (all `test/*.test.js` and `test/regression/*.test.js`) |
| `npm run test:regression` | Regression tests only (`test/regression/*.test.js`) |
| `node --check bin/cli.js` | CLI syntax validation |
| `node --check bin/tasks.js` | Task ledger module syntax validation |
| `node --check bin/mcp.js` | MCP server module syntax validation |

Tests use Node.js built-in `node:test` and spawn `bin/cli.js` as a real child process against temporary project directories. No external dependencies are required.

Before contributing, check that the behavior you're changing is reflected in the CLI implementation; do not document commands, flags, or capabilities that `bin/cli.js` does not actually provide.

## License and links

MIT License. See [LICENSE](LICENSE).

- Repository: https://github.com/atef01/PossumAgent
- npm package: https://www.npmjs.com/package/possumagent
