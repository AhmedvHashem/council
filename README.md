<div align="center">
  <img src="assets/logo.svg" alt="Council Logo" width="88" height="88" />
  <h1>Council</h1>
  <p><strong>Real-time N-seat hybrid research &amp; multi-round debate plugin for Antigravity, Claude Code, and Codex.</strong></p>
  <p>Combine any number of <strong>native provider subagents</strong> (<em>Fable, Opus, Sonnet</em> · <em>Astra, Sol</em> · <em>Carbon, Neon, Hydrogen</em>) with <strong>cross-provider CLI agents</strong> in one shared SSE Browser Debate Room — grounded in high-trust primary sources.</p>
</div>

---

## Overview

**Council** is invoked directly from inside **Antigravity**, **Claude Code**, or **OpenAI Codex**. You can convene a 2-seat duel, a 3-seat same-provider model panel, a 3-vendor cross-provider panel, or a 6+ seat mixed panel combining native subagents and external provider CLIs simultaneously:

1. **Hybrid Native + Cross-Provider Execution (Any $N \ge 2$ Seats):**
   - **Same-provider seats** run as **native subagents** inside your active host (`invoke_subagent` in Antigravity, `Agent` in Claude Code, `spawn_agent` in Codex) with per-seat model selection.
   - **Cross-provider seats** run concurrently in the background via each vendor's local CLI (`agy`, `claude`, `codex`) with live NDJSON streaming and stateful `--resume`.
2. **Primary-Source Research Discipline:** Every seat investigates against **high-trust primary sources** (repo source code, official vendor docs, specs/RFCs, first-party APIs — never secondary summaries) and cites the owning source (`path:line` or official URL) for every claim.
3. **Real-Time Browser Debate Room (`http://127.0.0.1:<port>` via SSE):** Responsive $N$-seat status grid showing each seat's model, execution mode (`coordinator`, `native subagent`, `cli stream`), live activity/tool trails, round-by-round cards, `PROPOSE` / `CHALLENGE` / `AGREE` badges, and a **Live Steer** bar for optional mid-debate guidance.
4. **Repo-Local Cited Research Notes + Permanent Transcripts:** Saves the synthesized, cited Markdown research note right where your repo keeps notes (e.g. `docs/`), alongside full `.md` and offline `.html` debate snapshots in `~/.council/debates/`.

```mermaid
flowchart LR
    U["You (inside Antigravity, Claude Code, or Codex)"] --> C["Active Agent (Coordinator)"]
    C -->|Native Subagent Tool| N1["Same-Provider Seats (e.g. Fable, Sonnet / Sol / Neon, Hydrogen)"]
    C <-->|HTTP + Relay| S["Live Browser Debate Room (127.0.0.1 SSE)"]
    S <-->|Concurrent stream-json + --resume| X1["Cross-Provider CLI Seats (agy / claude / codex)"]
```

---

## Prerequisites

- **[Bun](https://bun.sh/)** (`1.1+`) on `PATH`
- Whichever agent CLIs you include in your panels signed in on `PATH` (`agy`, `claude`, `codex`)

---

## Install as a Plugin

### Antigravity (`agy`)

```bash
agy plugin install https://github.com/AhmedvHashem/council
```

### Claude Code (`claude`)

```bash
claude plugin marketplace add AhmedvHashem/council
claude plugin install council@council
```

*(Or inside Claude Code: `/plugin marketplace add AhmedvHashem/council` then `/plugin install council@council`.)*

### OpenAI Codex (`codex`)

```bash
codex plugin marketplace add AhmedvHashem/council
codex plugin add council@council
```

---

## Example Prompts (From Inside Any Agent)

- **Default cross-provider council (`agy` + `claude` + `codex`):**
  > *"Use council to research the best state-sync architecture for this repo and save the cited findings in `docs/`."*
- **Same-provider native subagent council:**
  - Inside Claude Code: *"Run a council debate between Fable, Opus, and Sonnet on how to redesign this parser."*
  - Inside Codex: *"Use council with Astra and Sol to audit this module for race conditions."*
  - Inside Antigravity: *"Run a council between Carbon, Neon, and Hydrogen on our asset pipeline."*
- **Mixed 6-seat council (native subagents + cross-provider CLIs together):**
  > *"Convene a 6-agent council with Fable, Opus, Sonnet, Astra, Sol, and Neon to compare these three database designs."*

### Seat Spec Syntax

`<provider>[:<model>][#<customTag>]` (or bare model alias):

| Provider | Built-in Model Aliases |
| --- | --- |
| **Claude Code (`claude`)** | `fable`, `opus`, `sonnet`, `haiku` *(or any full Claude model ID)* |
| **OpenAI Codex (`codex`)** | `astra`, `sol`, `terra`, `luna` *(auto-resolves latest cached slug, or pass exact slug)* |
| **Antigravity (`agy`)** | `carbon`, `neon`, `hydrogen`, `helium` *(plus `-low`, `-medium`, `-high`, `-xhigh`)* |

---

## License

[MIT](LICENSE)
