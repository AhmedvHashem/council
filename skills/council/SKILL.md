---
name: council
description: >-
  Run a real-time 3-agent research and debate council across Antigravity (agy),
  Claude Code (claude), and OpenAI Codex (codex) against high-trust primary
  sources, with a live SSE browser debate room and a cited Markdown research
  note saved in the repo. Use whenever the user wants a topic researched with
  multiple agent opinions, docs/API/codebase facts cross-verified, a council or
  panel discussion, peer review, or invokes "council" / "/council".
---

# Council — Primary-Source 3-Agent Research & Debate

Coordinate a multi-round technical research investigation and debate across **Antigravity (`agy`)**, **Claude Code (`claude`)**, and **Codex (`codex`)**. You act as the **Player-Coach Coordinator**: you investigate primary sources independently for Round 1, launch the Live Browser Debate Room (`http://127.0.0.1:<port>`), cross-examine the other two agents in fresh contexts until consensus, and capture the cited findings as a Markdown file in the repository.

## Core Research Discipline (Primary Sources First)

1. **Primary sources over secondary write-ups:** Every agent (including you) must investigate against **high-trust primary sources** — actual repository source code (`path:line`), official vendor documentation, specs/RFCs, and first-party APIs/schemas — not secondary blog posts, forum summaries, or unverified model recall. Follow every claim back to the source that owns it.
2. **Cite every factual claim:** Attach the owning source (`path/to/file:line`, symbol, or official doc URL/section) to each claim. Uncited claims are treated as unverified hypotheses during cross-examination.
3. **Keep the main context lean:** The two peer CLIs automatically start with fresh context windows so their reading legwork stays out of your chat. If your own Round 1 investigation requires heavy multi-file or doc reading and your environment supports background read-only subagents (`research` / `Task`), delegate that reading legwork to a fresh background subagent before drafting your Round 1 brief.

## Locate the Bundled Script

`scripts/council.ts` sits alongside this `SKILL.md` file (`<this-skill-dir>/scripts/council.ts`). Invoke it with `bun "<this-skill-dir>/scripts/council.ts" ...` (or `council ...` if installed on `PATH`). Store temporary round scratch files under `~/.council/tmp/` (expand `~` to the user's home directory).

## Identify Your Coordinator ID

Pass your own ID to `--coordinator` so the orchestrator spawns the *other two* agents in fresh sessions while you coordinate:

- Running inside **Antigravity**: `--coordinator agy`
- Running inside **Claude Code**: `--coordinator claude`
- Running inside **Codex**: `--coordinator codex`

## Step-by-Step Coordinator Workflow

### 1. Blind Round 1 Primary-Source Investigation & Room Launch (`start`)

Before seeing any peer opinions (to prevent anchoring bias):

1. Investigate the question against primary sources (repo code, official docs, specs, first-party APIs). Do **not** modify project files during the debate.
2. Write your concise Round 1 assessment (150–350 words) to `~/.council/tmp/coord-r1.md`, citing the primary source for every claim, and ending with these **exact** two lines:
   ```text
   POSITION: <1-sentence summary of your recommended option>
   STANCE: PROPOSE
   ```
3. Launch the Live Browser Debate Room and dispatch the two peers in parallel (allow a command timeout of up to 5–10 minutes):
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" start --coordinator <agy|claude|codex> --topic "<user question>" --take-file "~/.council/tmp/coord-r1.md" --cwd "<workspace directory>"
   ```
   *(Add `--max-rounds <N>` if requested, or `--no-open` only if the user asked not to open a browser tab.)*

### 2. Primary-Source Cross-Examination & Convergence (`round`)

`start` outputs JSON containing `sessionId`, `url` (the live browser debate room), `peers` (each peer's Round 1 `position`, `stance`, and `response`), and `pendingInterjections` (any live guidance the user typed into the browser UI).

1. Audit both peers' findings and citations alongside any `pendingInterjections` (always prioritize live user guidance). Whenever peers disagree or make an uncited claim, verify directly against the primary source (code/spec/official docs).
2. Write your next-round rebuttal/synthesis (120–280 words) to `~/.council/tmp/coord-next.md`, addressing peers by name (`@Antigravity`, `@Claude Code`, `@Codex`):
   - Challenge uncited assumptions, secondary-source myths, missed edge cases, or over-engineering — **or** explicitly concede where a peer produced stronger primary-source evidence.
   - End with these **exact** two lines:
     ```text
     POSITION: <1-sentence summary of the option you now back>
     STANCE: <AGREE if all 3 agents now align on primary-source evidence, or CHALLENGE if pushing back / proposing a synthesis peers haven't confirmed yet>
     ```
3. Run the next round:
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" round --session "<sessionId>" --take-file "~/.council/tmp/coord-next.md"
   ```
4. Check the returned JSON:
   - If `shouldFinish` is `true` (`allPeersAgreed === true` or `round >= maxRounds`), move to Step 3.
   - Otherwise, write an updated `coord-next.md` addressing the remaining `CHALLENGE` or new `pendingInterjections` and run `round` again until `shouldFinish` is `true`.

### 3. Publish Verdict & Save Cited Research Note in the Repo (`finish`)

1. Write the synthesized findings to `~/.council/tmp/summary.md` as a clean, self-contained Markdown research document citing each claim's primary source:
   - **Recommended Option / Answer**: Concrete recommendation and actionable guidance.
   - **Primary-Source Evidence & Why It Won**: Key verified facts from official docs, specs, and repo code (`path:line` / URLs) surfaced during cross-examination.
   - **Trade-offs & Dissent**: Important caveats, rejected alternatives, or minority concerns.
2. Decide where to save the research Markdown file in the repository (unless the user explicitly asked for a chat-only reply or forbade repo file writes):
   - Inspect where the repo already keeps research, architecture, or design notes (e.g. `docs/`, `docs/research/`, `notes/`, `adr/`), matching its naming convention.
   - If the repo has no existing convention, choose a sensible path (such as `docs/research/<topic-slug>.md`) — or skip `--save-to` if outside a project repository.
3. Publish the verdict to the Live Browser Debate Room, finalize the `~/.council/debates/` transcripts, and (when applicable) write the repo research note via `--save-to`:
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" finish --session "<sessionId>" --summary-file "~/.council/tmp/summary.md" --save-to "<repo-research-note-path>"
   ```
4. Report the final synthesized conclusion concisely to the user, clearly stating where the cited research Markdown file was saved in the repo (alongside the live room / full debate transcript links).
