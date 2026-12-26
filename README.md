<div align="center">
  <img src="assets/logo.svg" alt="Council Logo" width="88" height="88" />
  <h1>Council</h1>
  <p><strong>Real-time 3-agent technical research &amp; multi-round debate plugin for Antigravity, Claude Code, and Codex.</strong></p>
  <p>Zero API keys. Zero PTY screen-scraping. Powered by your existing local CLI logins, native JSON streaming, stateful session resumption, and a live SSE Browser Debate Room.</p>
</div>

---

## Overview

When researching complex technical decisions, architecture trade-offs, or subtle codebase bugs, relying on a single AI model introduces model-specific blind spots. **Council** lets you start a multi-round technical debate **from inside any of the 3 agents** (**Antigravity**, **Claude Code**, or **OpenAI Codex**) — or directly from your terminal:

1. **Primary-Source Research in Fresh Contexts:** Every agent investigates against **high-trust primary sources** (actual repo source code, official vendor docs, specs/RFCs, first-party APIs — never secondary write-ups), tracing and citing the owning source for every claim while keeping reading legwork in fresh background contexts.
2. **Any Agent as Player-Coach Coordinator:** Whichever agent you are talking to writes its own **blind Round 1** findings first (preventing anchoring bias), launches the **Live Browser Debate Room** (`http://127.0.0.1:<port>`), and dispatches the other two local agent CLIs in parallel.
3. **Real-Time Browser Debate Room (SSE):** Watch all three agents think, inspect files/search docs, stream responses, and update `PROPOSE` / `CHALLENGE` / `AGREE` badges live. Includes an optional **Live Steer** input bar at the bottom so you can drop mid-debate constraints without pausing active speakers.
4. **Stateful Multi-Round Cross-Examination:** Rounds 2..N resume each agent's actual local CLI session (`agy --resume`, `claude --resume`, `codex exec resume`), auditing peers' citations against primary sources until all agents reach `STANCE: AGREE` (or hit `--max-rounds`, default `3`).
5. **Repo-Local Cited Research Notes + Debate Transcripts:** Saves the cited Markdown research report directly where your repo keeps notes (`--save-to`, e.g. `docs/`), plus full `.md` and offline `.html` debate transcripts under `~/.council/debates/`.

```mermaid
flowchart LR
    U["You (in Antigravity, Claude Code, Codex, or Shell)"] --> C["Coordinator Agent / Council CLI"]
    C <-->|HTTP + SSE| S["Live Browser Debate Room (127.0.0.1)"]
    S <-->|stream-json + --resume| A1["Antigravity (agy)"]
    S <-->|stream-json + --resume| A2["Claude Code (claude)"]
    S <-->|JSONL + exec resume| A3["Codex (codex)"]
```

---

## Prerequisites

- **[Bun](https://bun.sh/)** (`1.1+`) on `PATH`
- Signed-in local CLIs on `PATH`:
  - **Antigravity** (`agy`)
  - **Claude Code** (`claude`)
  - **OpenAI Codex** (`codex`)

---

## Install as a Plugin

### Antigravity (`agy`)

```bash
agy plugin install https://github.com/AhmedvHashem/council
```

### Claude Code (`claude`)

Run inside Claude Code (as two separate prompts) or from your shell:

```bash
claude plugin marketplace add AhmedvHashem/council
claude plugin install council@council
```

*(In interactive Claude Code: `/plugin marketplace add AhmedvHashem/council` then `/plugin install council@council`.)*

### OpenAI Codex (`codex`)

```bash
codex plugin marketplace add AhmedvHashem/council
codex plugin add council@council
```

### Optional Global `council` CLI Shim

To also invoke `council ask "<question>"` standalone from any terminal outside an agent:

```bash
bun ~/.gemini/config/plugins/council/skills/council/scripts/council.ts install-cli
```

---

## Usage

### Inside Any Agent (Antigravity, Claude Code, or Codex)

Ask naturally (or invoke `/council` in Claude Code / `$council` in Codex):

> *"Use council to research the best state-sync architecture for this project and report back once you all agree."*

### Standalone from Terminal

Runs all 3 agents autonomously across rounds and opens the Live Browser Debate Room:

```bash
council ask "Compare SQLite WAL vs per-session atomic JSON files for <50 sessions/day"
```

### CLI Reference

```text
Coordinated mode (driven turn-by-turn by the active agent):
  bun council.ts start  --coordinator <agy|claude|codex> --topic "<question>" --take-file <file> [--cwd <dir>] [--max-rounds 3] [--no-open]
  bun council.ts round  --session <id> --take-file <file>
  bun council.ts finish --session <id> --summary-file <file> [--save-to <repo-doc.md>] [--consensus true|false]

Standalone mode (spawns all 3 agents autonomously):
  bun council.ts ask "<question>" [--lead <agy|claude|codex>] [--cwd <dir>] [--max-rounds 3] [--save-to <repo-doc.md>] [--no-open] [--json]

Utilities:
  bun council.ts status --session <id>
  bun council.ts install-cli
```

---

## License

[MIT](LICENSE)
