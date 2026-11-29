<div align="center">
  <img src="./assets/possumagent-header.jpeg" alt="PossumAgent — One home. Every agent." width="100%" />

  <p>
    <strong>One home. Every agent.</strong><br />
    <em>Shared intelligence.</em>
  </p>
</div>

# PossumAgent

PossumAgent is a shared home for the skills, instructions, documentation, and knowledge that AI coding agents (Claude Code, Cursor, Codex, Gemini, Copilot, and custom agents) use to work effectively in your projects.

Instead of each agent maintaining its own fragmented copy of rules and skills, PossumAgent keeps one shared folder — inside your project (`.agents/`) or in an external location — and links every agent to it. Edit files in one place; every agent reads from it.

## What it does

- Shares one set of skills, docs, prompts, rules, and MCP configuration across all your AI coding agents.
- Links (or copies) agent folders such as `.claude/skills`, `.cursor/skills`, `.cursor/rules`, `.gemini/skills` to the shared folder.
- Generates agent-specific instructions (`CLAUDE.md`, `GEMINI.md`, `AGENTS.md`, Cursor rules, Copilot instructions) from the shared content.
- Lets you import your existing agent content, add starter packs, and install skills from public or private sources.

## Supported AI coding agents

Out of the box, PossumAgent supports:

- **Claude Code** — `.claude/`, `CLAUDE.md`
- **Cursor** — `.cursor/skills`, `.cursor/rules` (skills also generated as `skill-<name>.mdc`)
- **Codex** — `.codex/`
- **Gemini** — `.gemini/`, `GEMINI.md`
- **Copilot** — `.github/copilot-instructions.md` (generated from shared `AGENTS.md` plus a skill index)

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
2. Which agents to set up (claude, cursor, codex, gemini, copilot).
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
|---|---|
| `possumagent init [agents...]` | Guided setup (location, agents, link/copy, what to share, starter pack, layers) |
| `possumagent sync [agents...]` | Re-link everything using saved choices |
| `possumagent enable <agent...>` | Turn agents on |
| `possumagent disable <agent...>` | Turn agents off |
| `possumagent add-agent <name> --dir=.foo [--file=FOO.md] [--map=skills=skills,docs=docs]` | Register a custom agent |

### Content

| Command | What it does |
|---|---|
| `possumagent migrate [--include-root]` | Copy existing skills/docs from agent folders (and your own `docs/`, `skills/`) into the shared folder |
| `possumagent import <folder> [--as=skills\|docs\|prompts\|rules] [--move]` | Copy any folder or file you point at |
| `possumagent new-skill <name> [--global]` | Create a skill from a template |
| `possumagent list-skills [--available]` | Show skills and what can be installed |
| `possumagent install <skill\|kind/name>` | Add a skill |
| `possumagent remove <skill\|kind/name> [--yes]` | Delete a skill |
| `possumagent add <github:user/repo \| url \| path>` | Pull skills/docs from a repo |
| `possumagent update` | Refresh skills that came from sources |
| `possumagent publish [--remote=URL]` | Commit and push the shared folder |
| `possumagent watch` | Re-sync automatically on changes |

### Maintenance

| Command | What it does |
|---|---|
| `possumagent doctor [--fix]` | Find broken links, invalid skills, and oversized files |
| `possumagent stats [--top=N]` | Estimate the token cost of `AGENTS.md`, skills, and docs |
| `possumagent index on\|off` | Skill and doc index inside `AGENTS.md` (on by default) |
| `possumagent uninstall [--restore]` | Remove links, keep shared files, optionally restore originals |
| `possumagent list` | Show agents, settings, and packs |

### Task ledger

| Command | What it does |
|---|---|
| `possumagent task new "<goal>" [--steps="a;b;c"]` | Create and activate a task (max 8 steps) |
| `possumagent task status` | Compact status of the active task |
| `possumagent task next` | Mark next todo step as doing, print it |
| `possumagent task done [--note="..."] [--agent=NAME]` | Finish current step, print next step |
| `possumagent task report [--full]` | Human-readable report of the active task |
| `possumagent task resume [--to=claude\|codex\|cursor\|gemini]` | Print a handoff prompt for another agent |
| `possumagent task list / close / abandon` | List tasks, mark active as done/abandoned |
| `possumagent task stats` | Token estimates for the active task |
| `possumagent task setup` | Add AGENTS.md block and MCP server entry |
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
|---|---|---|
| `api` | `api-design`, `testing` | `api-guidelines.md` |
| `data` | `data-analysis` | `data-notes.md` |
| `example` | `example` | `README.md` |
| `webapp` | `frontend`, `testing` | `conventions.md` |

Choose a pack during `init` (`--pack=...`) or add one later. Each skill is a folder containing a `SKILL.md` with a YAML front-matter header (`name`, `description`) followed by the skill body — steps and rules an agent should follow when the task matches.

## Project structure

```
possumagent/
├── bin/cli.js              # Node.js CLI entry point (the `possumagent` command)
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
- Windows uses junctions (no admin). If links are blocked, PossumAgent copies instead; run `sync` after edits or use `watch`.

## Token saving

- **Index:** `AGENTS.md` gets a managed block listing each skill (name, one-line description, path) and each doc (title, path). Agents open a skill or doc only when the task matches, instead of reading everything. Refreshed on every `sync`. Turn it off with `possumagent index off`.
- **`stats`:** shows what is loaded every session (`AGENTS.md`) versus on demand (skills, docs), largest first. Tokens are estimated as characters divided by 4.
- **`doctor` warnings:** `AGENTS.md` over 500 words, an index over about 2,000 tokens, a skill over 1,500 words, a skill description over 200 characters, a doc over 3,000 words.

Writing habits that help: keep `AGENTS.md` to rules and pointers, write skills as short bullet steps, split big skills, put long reference text in `docs/`, and start a fresh agent session for each new task.

## Task ledger and handoff

PossumAgent includes a per-project task ledger that lets an agent save its work as small steps, mark each step done, and hand off to another agent mid-task. If an agent hits its usage limit, any other agent can read the ledger and continue exactly where it stopped.

### Storage

Tasks live in `.possum-agent-tasks/` (one project, not the shared hub). One JSON file per task, plus a `current` pointer file for the active task. Git snapshots (branch + up to 8 changed files) are taken on every state change. Secrets in goals, titles, and notes are redacted before saving.

### Commands

| Command | What it does |
|---|---|
| `possumagent task new "<goal>" [--steps="a;b;c"]` | Create and activate a task (max 8 steps) |
| `possumagent task status` | Compact status (goal, progress, current step, remaining) |
| `possumagent task next` | Mark next todo step as doing, print it |
| `possumagent task done [--note="..."] [--agent=NAME]` | Finish current step, save agent/time/note/git, print next step |
| `possumagent task report [--full]` | Human-readable report with all steps and git snapshots |
| `possumagent task resume [--to=claude\|codex\|cursor\|gemini]` | Print a ready-to-paste handoff prompt for another agent |
| `possumagent task list / close / abandon` | List tasks, mark active as done or abandoned |
| `possumagent task stats` | Token estimates for tool definitions, AGENTS.md block, replies, ledger |
| `possumagent task setup` | Add AGENTS.md task block + MCP server entry to mcp.json |

All commands accept `--dry-run`.

### MCP server

`possumagent mcp` starts a stdio JSON-RPC 2.0 server with four tools:

- `task_plan(goal, steps)` — create and activate a task (max 8 steps, titles max 80 chars)
- `task_next()` — return or start the current step ("Resumed from <agent>" if another agent stopped mid-step)
- `task_done(note?)` — finish current step, return next step in the same reply (notes max 200 chars)
- `task_status()` — compact status (goal, done count, last 2 notes, current step, remaining titles max 5, changed files max 8)

The calling agent is identified from the MCP client's `clientInfo.name`. Tool descriptions are one line each; the total `tools/list` payload is under 1,500 characters.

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

`possumagent task setup` appends a 4-line task block to `AGENTS.md` between `<!-- possumagent:tasks:start -->` and `<!-- possumagent:tasks:end -->` markers (idempotent, never duplicates). It also adds a `possumagent` MCP server entry to `.agents/mcp.json` (command: `npx`, args: `["-y", "possumagent", "mcp"]`), which the existing sync links to `.mcp.json` (Claude Code) and `.cursor/mcp.json` (Cursor).

For agents without MCP integration, run `possumagent task done --note "..."` after each step.

## Contributing

Contributions are welcome. PossumAgent is a Node.js CLI — `bin/cli.js` is the entry point, and agent paths live in the `BUILTIN` map at the top of that file.

Before contributing, check that the behavior you're changing is reflected in the CLI implementation; do not document commands, flags, or capabilities that `bin/cli.js` does not actually provide.

## License

MIT License. See [LICENSE](LICENSE).
