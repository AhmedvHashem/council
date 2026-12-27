---
name: council
description: >-
  Run a real-time multi-agent research and debate council of any size (2, 3, 5,
  or more seats) combining your own provider's native subagents (e.g. Fable,
  Opus, Sonnet; Astra, Sol; Carbon, Neon, Hydrogen) with cross-provider CLI
  agents across Antigravity (agy), Claude Code (claude), and Codex (codex) in a
  live SSE Browser Debate Room against high-trust primary sources. Use whenever
  the user wants multiple agent or model opinions, a council/panel debate, peer
  review, or invokes "council" / "/council".
---

# Council — Real-Time N-Seat Hybrid Research & Debate

Coordinate a multi-round technical research investigation and debate across **any number of seats ($N \ge 2$)** in a live **Browser Debate Room (`http://127.0.0.1:<port>`)**:

- **Same-provider seats** run as **native subagents** inside your own host environment (zero external CLI cold-start).
- **Cross-provider seats** stream concurrently in the background via each provider's local CLI (`agy`, `claude`, `codex`).
- Both can be **freely mixed in the same debate** at any panel size.

## Core Research Discipline (Primary Sources First)

1. **Primary sources over secondary write-ups:** Every seat (including you) must investigate against **high-trust primary sources** — actual repository source code (`path:line`), official vendor documentation, specs/RFCs, and first-party APIs/schemas — never secondary blog summaries or unverified recall. Follow every claim back to the source that owns it.
2. **Cite every factual claim:** Attach the owning source (`path/to/file:line`, symbol, or official doc URL/section) to each claim. Uncited claims are challenged during cross-examination.
3. **Keep your main context lean:** Delegate heavy Round 1 reading legwork to a fresh background read-only subagent if needed before writing your own blind Round 1 brief.

## Locate the Internal Engine

`scripts/council.ts` sits alongside this `SKILL.md` (`<this-skill-dir>/scripts/council.ts`). Always invoke it via `bun "<this-skill-dir>/scripts/council.ts" <command> ...` and store temporary round markdown files under `~/.council/tmp/` (expand `~` to the user's home directory).

## Seat Specs (`--coordinator` and `--seats`)

A seat spec has the form `<provider>[:<model>][#<tag>]` (bare model aliases also work):

- **Claude Code (`claude`):** `claude`, `claude:fable` (or `fable`), `claude:opus` (`opus`), `claude:sonnet` (`sonnet`), `claude:haiku` (`haiku`)
- **OpenAI Codex (`codex`):** `codex`, `codex:astra` (`astra`), `codex:sol` (`sol`), `codex:terra` (`terra`), `codex:luna` (`luna`), or any exact slug
- **Antigravity (`agy`):** `agy`, `agy:carbon` (`carbon`), `agy:neon` (`neon`), `agy:hydrogen` (`hydrogen`), `agy:helium` (`helium`), or effort variants like `agy:neon-xhigh`
- **Custom tags for duplicate models:** `claude:opus#pro,claude:opus#skeptic`

### Choosing the Panel

- **If the user doesn't specify models/agents:** default to `--seats agy,claude,codex` with your own provider (`agy`, `claude`, or `codex`) as `--coordinator`.
- **Same-provider examples:**
  - Inside Claude Code: `--coordinator claude:opus --seats claude:fable,claude:opus,claude:sonnet`
  - Inside Codex: `--coordinator codex:astra --seats codex:astra,codex:sol`
  - Inside Antigravity: `--coordinator agy:carbon --seats agy:carbon,agy:neon,agy:hydrogen`
- **Mixed N-seat examples (any size):**
  - `--coordinator claude:opus --seats claude:fable,claude:opus,claude:sonnet,codex:astra,codex:sol,agy:carbon,agy:neon`

*(If `--coordinator` matches one of the entries in `--seats`, that entry becomes the Coordinator; otherwise it is automatically added as Seat 1.)*

---

## Step-by-Step Coordinator Workflow

### 1. Blind Round 1 Research & Open the Debate Room (`open`)

1. Do your own focused read-only primary-source investigation first (before seeing any peer output, preventing anchoring). Do **not** modify project files during the debate.
2. Write your concise blind Round 1 findings (150–350 words, citing primary sources) to `~/.council/tmp/coord-r1.md`, ending with these **exact** two lines:
   ```text
   POSITION: <1-sentence summary of your recommended option>
   STANCE: PROPOSE
   ```
3. Open the Live Browser Debate Room **as a background/daemon command** using `--serve` (in Antigravity: `IsDaemon: true, WaitMsBeforeAsync: 3000`; in Claude Code: `run_in_background: true`; in Codex: background command session — this keeps the room server alive across rounds even in sandboxes that clean up child processes when foreground commands exit):
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" open --serve --coordinator "<your-seat-spec>" --seats "<comma-separated-seats>" --topic "<user question>" --cwd "<workspace directory>"
   ```
   *(Optional: `--max-rounds <N>`, default `3`; `--no-open` only if the user asked not to open a browser tab. Wait ~2s to read the printed JSON containing `sessionId`, `url`, `nativeSeats`, and `cliSeats`.)*

### 2. Run Round 1 & Subsequent Cross-Examination Rounds

#### Case A — Pure Cross-Provider Panel (`nativeSeats` is empty)

Run the round in a single blocking call (`--wait` waits for all background CLI stream seats to finish):

```bash
bun "<this-skill-dir>/scripts/council.ts" begin-round --session "<sessionId>" --take-file "~/.council/tmp/coord-r1.md" --wait
```

#### Case B — Panel Includes Same-Provider Native Subagents (`nativeSeats` has 1+ seats)

1. Start the round **without** `--wait` (this posts your card and immediately launches any cross-provider `cliSeats` concurrently in the background while returning `nativeTasks` in <100ms):
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" begin-round --session "<sessionId>" --take-file "~/.council/tmp/coord-r1.md"
   ```
2. **Immediately spawn/resume all `nativeTasks` in parallel** in a single turn using your own native subagent tool (so they execute concurrently alongside any background `cliSeats`):
   - **In Antigravity:**
     - Round 1: call `invoke_subagent({ TypeName: "self", Role: task.label, Prompt: task.prompt, Model: task.model || "inherit" })` for each task; save each returned `conversationId` per `seatId`.
     - Round 2+: call `send_message({ Recipient: savedConversationId, Message: task.prompt })` for each task.
   - **In Claude Code:**
     - Call `Agent({ description: task.label + " Round " + round, prompt: task.prompt, model: task.modelAlias })` (where `model` is `"fable"`, `"opus"`, `"sonnet"`, or `"haiku"`) in parallel for all `nativeTasks` (or `SendMessage` if resuming a live agent handle).
   - **In OpenAI Codex:**
     - Round 1: call `spawn_agent` (`task_name: task.seatId`, `message: task.prompt`, `model: task.model`) in parallel for each task; save each agent handle.
     - Round 2+: call `send_input` + `wait` on each saved agent handle with `task.prompt`.
3. As the native subagents return their responses, write each response to `~/.council/tmp/<seatId>.md` and relay it to the Browser Debate Room with `post-turn` (pass `--wait` on the **last** `post-turn` of the round—or call `await-round` afterward—to join any running `cliSeats` and retrieve the full round summary):
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" post-turn --session "<sessionId>" --seat "<seatId>" --take-file "~/.council/tmp/<seatId>.md"
   bun "<this-skill-dir>/scripts/council.ts" await-round --session "<sessionId>"
   ```

### 3. Iterate Rounds Until Convergence

Inspect the round summary JSON (`peers`, `pendingInterjections`, `consensusReached`, `shouldFinish`):

1. If `shouldFinish` is `false`:
   - Audit all peers' arguments and citations against primary sources, and honor any `pendingInterjections` typed by the user in the browser UI.
   - Write your Round $R+1$ rebuttal/synthesis (120–280 words, addressing peers by `@Label` and citing owning primary sources) to `~/.council/tmp/coord-next.md`, ending with:
     ```text
     POSITION: <1-sentence summary of the option you now back>
     STANCE: <AGREE if all seats now align on primary-source evidence, or CHALLENGE if pushing back / proposing a synthesis peers haven't confirmed yet>
     ```
   - Repeat Step 2 (`begin-round` → native subagents + `post-turn` + `await-round`, or `begin-round --wait` if `nativeSeats` is empty) until `shouldFinish` is `true`.

### 4. Publish Verdict & Save Cited Research Note in the Repo (`finish`)

1. Write the synthesized findings to `~/.council/tmp/summary.md` as a self-contained Markdown research document citing each factual claim's primary source:
   - **Recommended Option / Answer**: Concrete recommendation and actionable guidance.
   - **Primary-Source Evidence & Why It Won**: Verified facts from official docs, specs, and repo code (`path:line` / URLs) surfaced during cross-examination.
   - **Trade-offs & Dissent**: Rejected alternatives, caveats, or minority concerns.
   - **Sources**: Bullet list of the verified primary sources.
2. Unless the user explicitly asked for a chat-only reply or forbade repo writes, pick where to save the research Markdown note inside the repository by matching existing repo conventions (e.g. `docs/`, `docs/research/`, `notes/`, `adr/`, or a sensible path if none exists).
3. Finalize the Browser Debate Room and save the transcripts:
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" finish --session "<sessionId>" --summary-file "~/.council/tmp/summary.md" --save-to "<repo-research-note-path>"
   ```
4. Present the final conclusion concisely to the user, noting where the cited Markdown research file was saved in the repo along with the live room URL and debate transcript paths.
