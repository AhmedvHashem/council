---
name: council
description: >-
  Run a real-time 3-agent research and debate council across Antigravity (agy),
  Claude Code (claude), and OpenAI Codex (codex) with a live SSE browser debate
  room. Use whenever the user asks for multiple agent opinions, a council or
  panel discussion, cross-agent peer review, or invokes "council" / "/council".
---

# Council — Real-Time 3-Agent Research & Debate

Coordinate a multi-round technical research discussion between **Antigravity (`agy`)**, **Claude Code (`claude`)**, and **Codex (`codex`)**. You act as the **Player-Coach Coordinator**: you contribute your own blind Round 1 findings, launch the Live Browser Debate Room (`http://127.0.0.1:<port>`), debate the other two agents across rounds until consensus, and report the final verdict.

## Locate the Bundled Script

`scripts/council.ts` sits directly alongside this `SKILL.md` file (`<this-skill-dir>/scripts/council.ts`). Invoke it with `bun "<this-skill-dir>/scripts/council.ts" ...` (or `council ...` if installed on `PATH`). Store temporary round markdown files under `~/.council/tmp/` (expand `~` to the user's home directory, e.g. `$HOME/.council/tmp` or `$env:USERPROFILE\.council\tmp`).

## Identify Your Coordinator ID

Pass your own ID to `--coordinator` so the orchestrator spawns the *other two* agents as peers while you participate directly from this session:

- Running inside **Antigravity**: `--coordinator agy`
- Running inside **Claude Code**: `--coordinator claude`
- Running inside **Codex**: `--coordinator codex`

## Step-by-Step Coordinator Workflow

### 1. Blind Round 1 Research & Room Launch (`start`)

Before seeing any peer opinions (to prevent anchoring bias):

1. Do your own focused read-only investigation of the user's question (read relevant files, grep, or search docs/web). Do **not** modify project files during research.
2. Write your concise Round 1 assessment (150–350 words) to `~/.council/tmp/coord-r1.md`, ending with these **exact** two lines:
   ```text
   POSITION: <1-sentence summary of your recommended option>
   STANCE: PROPOSE
   ```
3. Run `start` (allow a command timeout of up to 5–10 minutes, as the two peer CLIs research in parallel and stream live to the browser):
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" start --coordinator <agy|claude|codex> --topic "<user question>" --take-file "~/.council/tmp/coord-r1.md" --cwd "<workspace directory>"
   ```
   *(Add `--max-rounds <N>` if the user requested more/fewer than the default 3 rounds, or `--no-open` only if the user asked not to auto-open a browser tab.)*

### 2. Cross-Examination & Convergence Rounds (`round`)

`start` outputs JSON containing `sessionId`, `url` (the live browser debate room), `peers` (each peer's Round 1 `position`, `stance`, and `response`), and `pendingInterjections` (any live guidance the user typed into the browser UI).

1. Inspect both peers' arguments and any `pendingInterjections` (always prioritize live user guidance). Verify disputed claims against actual files or docs if needed.
2. Write your next-round rebuttal/synthesis (120–280 words) to `~/.council/tmp/coord-next.md`, addressing peers directly by name (`@Antigravity`, `@Claude Code`, `@Codex`):
   - Challenge weak assumptions, missed edge cases, or unnecessary complexity, **or** explicitly concede where a peer found better evidence.
   - End with these **exact** two lines:
     ```text
     POSITION: <1-sentence summary of the option you now back>
     STANCE: <AGREE if all 3 agents already align on the core approach, or CHALLENGE if pushing back / proposing a synthesis peers haven't confirmed yet>
     ```
3. Run the next round:
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" round --session "<sessionId>" --take-file "~/.council/tmp/coord-next.md"
   ```
4. Check the returned JSON:
   - If `shouldFinish` is `true` (`allPeersAgreed === true` or `round >= maxRounds`), move to Step 3.
   - Otherwise, write an updated `coord-next.md` addressing the remaining `CHALLENGE` or any new `pendingInterjections` and run `round` again until `shouldFinish` is `true`.

### 3. Publish Final Verdict & Report Back (`finish`)

1. Write a clear, actionable synthesis to `~/.council/tmp/summary.md` with:
   - **Recommended Option**: The winning design/answer and concrete next steps.
   - **Why It Won**: Key evidence and insights surfaced during the 3-agent debate.
   - **Trade-offs / Remaining Dissent**: Important caveats or minority points (if consensus wasn't unanimous).
2. Publish the verdict to the Live Browser Debate Room and finalize the saved `.md` and `.html` transcripts:
   ```bash
   bun "<this-skill-dir>/scripts/council.ts" finish --session "<sessionId>" --summary-file "~/.council/tmp/summary.md"
   ```
3. Present the final answer concisely to the user in chat, including the live room URL and saved Markdown/HTML transcript paths returned by `finish`.
