<div align="center">
  <img src="./assets/possumagent-header.jpeg" alt="PossumAgent — One home. Every agent." width="100%" />

  <p>
    <strong>One home. Every agent.</strong><br />
    <em>Share • Build • Collaborate</em>
  </p>
</div>

One shared folder of skills, docs and instructions for Claude Code, Cursor, Codex, Gemini, Copilot and any custom agent.

## Install in a project

```bash
cd my-project
npx github:YOUR_USER/possum-agent init
```

`init` asks, in order:

1. Where the shared folder lives: inside the project (`.agents/`) or an external folder.
2. Which agents to set up (checklist).
3. Link (symlink) or copy.
4. What to share: skills, docs, prompts, rules, MCP config.
5. Starter content: example, empty, webapp, api, data.
6. Whether to also use a global folder (project files override global ones).
7. Whether to import content the agents already have.

Skip any question with flags, or accept all defaults with `--yes`.

## Already have your own skills, docs or agent folders?

`init` finds them and asks which to copy into the shared folder (inside the project or external):

- Content in agent folders such as `.claude/skills`, `.cursor/skills`, `.cursor/rules`, `.gemini/skills`.
- Your own project-level `docs/`, `skills/`, `prompts/`, `rules/` folders (not selected by default, since `docs/` is often a website; pick them in the checklist or use `--include-root`).
- Your existing `CLAUDE.md`, `GEMINI.md` or `AGENTS.md`, which becomes the shared instructions file.

What happens next:

- Selected items are **copied** to the shared folder. Identical items are skipped, so the same skill found in two agents is copied once.
- If the shared folder already has an item with the same name but different content (for example an external folder used by several projects), you choose: keep the shared one, copy yours under a new name (`name-from-claude`), or overwrite.
- Agent folders are then replaced by links; the originals are moved to `.possum-agent-backup/` so nothing is lost. Your own project-level folders and unselected agents are left untouched.

Later, copy more at any time:

```bash
possum-agent migrate                         # re-scan agent folders
possum-agent import ./my-skills --as=skills  # any folder
possum-agent import ./old-notes --as=docs --move
possum-agent import ./deploy                 # a folder containing SKILL.md becomes one skill
```

## Commands

| Command | What it does |
|---|---|
| `init [agents...]` | Guided setup |
| `sync [agents...]` | Re-link using saved choices |
| `enable` / `disable <agent...>` | Turn agents on or off |
| `add-agent <name> --dir=.foo [--file=FOO.md]` | Register a custom agent |
| `migrate [--include-root]` | Copy existing skills/docs from agent folders (and your own `docs/`, `skills/`) into the shared folder |
| `import <folder> [--as=docs\|skills\|prompts\|rules] [--move]` | Copy any folder or file you point at |
| `watch` | Re-sync automatically on changes |
| `doctor [--fix]` | Find broken links, invalid skills and oversized files |
| `stats [--top=N]` | Estimate the token cost of AGENTS.md, skills and docs |
| `index on\|off` | Skill and doc index inside AGENTS.md (on by default) |
| `uninstall [--restore]` | Remove links, keep shared files, optionally restore originals |
| `new-skill <name> [--global]` | Create a skill from a template |
| `list-skills [--available]` | Show skills and what can be installed |
| `install` / `remove <skill>` | Add or delete a skill |
| `add <github:user/repo \| url \| path>` | Pull skills/docs from a repo |
| `update` | Refresh skills that came from sources |
| `publish [--remote=URL]` | Commit and push the shared folder |
| `list` | Show agents, settings, packs |

Any command accepts `--dry-run` to preview changes.

## Init flags

```
--local | --external[=PATH]      --agents=claude,cursor
--link | --copy                  --share=skills,docs,prompts,rules,mcp
--pack=example|empty|webapp|api|data
--layers | --no-layers           --migrate | --no-migrate | --include-root
--on-conflict=keep|rename|overwrite
--no-backup  --no-gitignore  --no-index  --yes
```

## Safety

- Existing files are moved to `.possum-agent-backup/<time>/`, never deleted. `uninstall --restore` puts them back.
- `.gitignore` is updated automatically (backups always; links and config too for external or global setups).
- Windows uses junctions (no admin). If links are blocked it copies instead; run `sync` after edits or use `watch`.

## Agent formats

- Cursor: every skill is also generated as `.cursor/rules/skill-<name>.mdc`.
- Copilot: `.github/copilot-instructions.md` is generated from `AGENTS.md` plus a skill index.
- Others: folders link straight to the shared folder, and `CLAUDE.md`, `GEMINI.md`, `AGENTS.md` link to the shared `AGENTS.md`.

Add or change an agent's paths in the `BUILTIN` map at the top of `bin/cli.js`.

## Remote sources

A source repo can contain `skills/`, `docs/`, `prompts/`, `rules/` folders, or just folders that each hold a `SKILL.md`.

## Saving tokens

- **Index:** `AGENTS.md` gets a managed block listing each skill (name, one-line description, path) and each doc (title, path). Agents open a skill or doc only when the task matches, instead of reading everything. It is refreshed on every `sync`. Turn it off with `possum-agent index off`.
- **`stats`:** shows what is loaded every session (`AGENTS.md`) versus on demand (skills, docs), largest first. Tokens are estimated as characters divided by 4.
- **`doctor` warnings:** `AGENTS.md` over 500 words, an index over about 2,000 tokens, a skill over 1,500 words, a skill description over 200 characters, a doc over 3,000 words.

Writing habits that help: keep `AGENTS.md` to rules and pointers, write skills as short bullet steps, split big skills, put long reference text in `docs/`, and start a fresh agent session for each new task.
