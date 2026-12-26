import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentId, Stance } from "./types";
import { AGENTS } from "./types";

export interface StreamCallbacks {
  onSessionId: (id: string) => void;
  onStatus: (state: "thinking" | "tool" | "streaming", activity: string) => void;
  onTool: (label: string) => void;
  onDelta: (delta: string, fullSoFar: string) => void;
}

export interface RunTurnOptions {
  agent: AgentId;
  prompt: string;
  cwd: string;
  sessionDir: string;
  round: number;
  remoteSessionId?: string;
  timeoutMs?: number;
  callbacks: StreamCallbacks;
}

export interface RunTurnResult {
  text: string;
  cleanText: string;
  stance: Stance;
  position: string;
  remoteSessionId?: string;
  tools: string[];
  durationMs: number;
  error?: string;
}

function cleanChildEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    // Prevent nested-session blocks when invoked from inside Claude Code or similar CLIs
    if (k === "CLAUDECODE" || k === "CLAUDE_CODE_ENTRYPOINT") continue;
    env[k] = v;
  }
  return env;
}

function shortPathOrArg(val: unknown): string {
  if (!val || typeof val !== "string") return "";
  const normalized = val.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length >= 2) return parts.slice(-2).join("/");
  return normalized.slice(0, 48);
}

export function parseFooter(rawText: string, defaultStance: Stance): {
  cleanText: string;
  stance: Stance;
  position: string;
} {
  const text = rawText.trim();
  let stance: Stance = defaultStance;
  let position = "";

  const stanceMatches = [...text.matchAll(/^\s*(?:\*\*|[-*]\s*)?STANCE\s*(?:\*\*)?:\s*\*?\*?(PROPOSE|CHALLENGE|AGREE|SYNTHESIS)\b.*$/gim)];
  if (stanceMatches.length > 0) {
    const val = stanceMatches[stanceMatches.length - 1][1].toUpperCase() as Stance;
    stance = val;
  }

  const posMatches = [...text.matchAll(/^\s*(?:\*\*|[-*]\s*)?POSITION\s*(?:\*\*)?:\s*(.+)$/gim)];
  if (posMatches.length > 0) {
    position = posMatches[posMatches.length - 1][1].replace(/\*\*$/g, "").trim();
  }

  const lines = text.split(/\r?\n/);
  const filtered = lines.filter((line) => {
    if (/^\s*(?:\*\*|[-*]\s*)?STANCE\s*(?:\*\*)?:\s*\*?\*?(PROPOSE|CHALLENGE|AGREE|SYNTHESIS)\b/i.test(line)) {
      return false;
    }
    if (/^\s*(?:\*\*|[-*]\s*)?POSITION\s*(?:\*\*)?:\s*.+$/i.test(line)) {
      return false;
    }
    return true;
  });

  const cleanText = filtered.join("\n").trim() || text;
  if (!position) {
    const firstNonEmpty = cleanText
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find((l) => l.length > 8);
    position = firstNonEmpty ? firstNonEmpty.slice(0, 120) : "";
  }

  return { cleanText, stance, position };
}

async function readNdjsonLines(
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line) onLine(line);
    }
  }
  buffer += decoder.decode();
  const tail = buffer.trim();
  if (tail) onLine(tail);
}

export async function runAgentTurn(opts: RunTurnOptions): Promise<RunTurnResult> {
  const started = Date.now();
  const defaultStance: Stance = opts.round === 1 ? "PROPOSE" : "CHALLENGE";
  const tools: string[] = [];
  let remoteSessionId = opts.remoteSessionId;
  let accumulated = "";
  let finalResultText = "";
  let errorMsg: string | undefined;

  const recordTool = (label: string) => {
    const clean = label.trim().slice(0, 90);
    if (!clean) return;
    if (tools[tools.length - 1] !== clean) {
      tools.push(clean);
      opts.callbacks.onTool(clean);
    }
    opts.callbacks.onStatus("tool", clean);
  };

  let cmd: string[] = [];
  let stdinPayload: string | null = null;

  if (opts.agent === "agy") {
    mkdirSync(opts.sessionDir, { recursive: true });
    let promptArg = opts.prompt;
    // Avoid Windows 32KB command-line limit on multi-round transcripts
    if (opts.prompt.length > 9000) {
      const promptFile = join(opts.sessionDir, `prompt-agy-r${opts.round}.md`).replace(/\\/g, "/");
      writeFileSync(promptFile, opts.prompt, "utf-8");
      promptArg = `Read the full council round instructions and peer arguments in ${promptFile} using read_file, then respond directly following every instruction in that file. Do NOT modify any workspace files.`;
    }
    cmd = [
      "agy",
      "--output-format",
      "stream-json",
      "--sandbox",
      "--mode",
      "auto",
      "--add-dir",
      opts.cwd,
      ...(remoteSessionId ? ["--resume", remoteSessionId] : []),
      `-p=${promptArg}`,
    ];
  } else if (opts.agent === "claude") {
    cmd = [
      "claude",
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-mode",
      "plan",
      "--allowedTools",
      "Read,Glob,Grep,WebSearch,WebFetch",
      ...(remoteSessionId ? ["--resume", remoteSessionId] : []),
    ];
    stdinPayload = opts.prompt;
  } else if (opts.agent === "codex") {
    if (remoteSessionId) {
      cmd = [
        "codex",
        "exec",
        "resume",
        remoteSessionId,
        "-",
        "--json",
        "--web-search",
        "live",
        "--skip-git-repo-check",
      ];
    } else {
      cmd = [
        "codex",
        "exec",
        "-",
        "--json",
        "-s",
        "read-only",
        "--web-search",
        "live",
        "--skip-git-repo-check",
      ];
    }
    stdinPayload = opts.prompt;
  }

  opts.callbacks.onStatus("thinking", `${AGENTS[opts.agent].name} starting Round ${opts.round}...`);

  const proc = Bun.spawn(cmd, {
    cwd: opts.cwd,
    env: cleanChildEnv(),
    stdin: stdinPayload !== null ? "pipe" : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  if (stdinPayload !== null && proc.stdin) {
    proc.stdin.write(stdinPayload);
    if (!stdinPayload.endsWith("\n")) proc.stdin.write("\n");
    proc.stdin.end();
  }

  const timeoutMs = opts.timeoutMs ?? 360_000;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {}
  }, timeoutMs);

  let claudeNeedParagraphBreak = false;

  const stdoutPromise = readNdjsonLines(proc.stdout, (line) => {
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }

    if (opts.agent === "agy") {
      const cid =
        obj.conversation_id ||
        obj.step_update?.conversation_id ||
        obj.result?.conversation_id;
      if (cid && cid !== remoteSessionId) {
        remoteSessionId = cid;
        opts.callbacks.onSessionId(cid);
      }

      if (obj.event === "step_update" && obj.step_update) {
        const su = obj.step_update;
        if (su.step_type === "tool" || su.tool_name) {
          const tName = su.tool_name || su.tool_info?.name || "tool";
          const params = su.tool_info?.parameters || {};
          const target =
            shortPathOrArg(params.Path || params.path || params.query || params.CommandLine) || "";
          if (tName !== "invoke_subagent") {
            recordTool(target ? `${tName}: ${target}` : tName);
          }
        }
        if (su.step_type === "subagent") {
          const role = su.subagent_info?.subagents?.[0]?.role || "research";
          recordTool(`subagent: ${role}`);
        }
        if (su.step_type === "agent_response" && typeof su.text_delta === "string" && su.text_delta) {
          accumulated += su.text_delta;
          opts.callbacks.onStatus("streaming", "Writing response...");
          opts.callbacks.onDelta(su.text_delta, accumulated);
        }
      } else if (obj.event === "result" && obj.result) {
        if (typeof obj.result.response === "string" && obj.result.response.trim()) {
          finalResultText = obj.result.response;
        }
        if (obj.result.status === "ERROR" && obj.result.error) {
          errorMsg = String(obj.result.error);
        }
      }
    } else if (opts.agent === "claude") {
      if (obj.session_id && obj.session_id !== remoteSessionId) {
        remoteSessionId = obj.session_id;
        opts.callbacks.onSessionId(obj.session_id);
      }

      if (obj.type === "stream_event" && obj.event) {
        const ev = obj.event;
        if (ev.type === "content_block_start") {
          if (ev.content_block?.type === "thinking") {
            opts.callbacks.onStatus("thinking", "Thinking deeply...");
          } else if (ev.content_block?.type === "tool_use") {
            recordTool(`${ev.content_block.name || "tool"}`);
            claudeNeedParagraphBreak = accumulated.trim().length > 0;
          } else if (ev.content_block?.type === "text" && claudeNeedParagraphBreak) {
            claudeNeedParagraphBreak = false;
            accumulated += "\n\n";
            opts.callbacks.onDelta("\n\n", accumulated);
          }
        } else if (ev.type === "content_block_delta") {
          if (ev.delta?.type === "thinking_delta") {
            opts.callbacks.onStatus("thinking", "Thinking deeply...");
          } else if (ev.delta?.type === "text_delta" && typeof ev.delta.text === "string") {
            accumulated += ev.delta.text;
            opts.callbacks.onStatus("streaming", "Writing response...");
            opts.callbacks.onDelta(ev.delta.text, accumulated);
          }
        }
      } else if (obj.type === "assistant" && Array.isArray(obj.message?.content)) {
        for (const block of obj.message.content) {
          if (block?.type === "tool_use") {
            const inp = block.input || {};
            const target = shortPathOrArg(
              inp.file_path || inp.pattern || inp.path || inp.query || inp.url
            );
            recordTool(target ? `${block.name}: ${target}` : `${block.name}`);
          }
        }
      } else if (obj.type === "result") {
        if (typeof obj.result === "string" && obj.result.trim()) {
          finalResultText = obj.result;
        }
        if (obj.is_error && obj.result) {
          errorMsg = String(obj.result);
        }
      }
    } else if (opts.agent === "codex") {
      if (obj.type === "thread.started" && obj.thread_id) {
        remoteSessionId = obj.thread_id;
        opts.callbacks.onSessionId(obj.thread_id);
      } else if (obj.type === "turn.started") {
        opts.callbacks.onStatus("thinking", "Reasoning & inspecting...");
      } else if (
        (obj.type === "item.started" || obj.type === "item.updated" || obj.type === "item.completed") &&
        obj.item
      ) {
        const it = obj.item;
        if (it.type === "reasoning") {
          opts.callbacks.onStatus("thinking", "Reasoning...");
        } else if (it.type === "command_execution") {
          if (obj.type === "item.started") {
            const cmdStr = String(it.command || "")
              .replace(/^.*-Command\s+/i, "")
              .replace(/^['"]|['"]$/g, "")
              .slice(0, 60);
            recordTool(`shell: ${cmdStr || "inspect"}`);
          }
        } else if (it.type === "web_search" || it.type === "web_search_call") {
          if (obj.type === "item.started") {
            recordTool(`web_search: ${shortPathOrArg(it.query) || "live"}`);
          }
        } else if (it.type === "mcp_tool_call" || it.type === "tool_call") {
          if (obj.type === "item.started") {
            recordTool(`${it.tool || it.name || "tool"}`);
          }
        } else if (it.type === "agent_message" && typeof it.text === "string" && it.text.trim()) {
          if (obj.type === "item.completed") {
            if (it.phase === "commentary") {
              opts.callbacks.onStatus("thinking", it.text.slice(0, 110));
            } else {
              const addition = accumulated ? `\n\n${it.text}` : it.text;
              accumulated += addition;
              finalResultText = accumulated;
              opts.callbacks.onStatus("streaming", "Delivered response");
              opts.callbacks.onDelta(addition, accumulated);
            }
          }
        }
      } else if (obj.type === "error" && obj.message) {
        errorMsg = String(obj.message);
      }
    }
  });

  const stderrTextPromise = new Response(proc.stderr).text();
  const [_, stderrText, exitCode] = await Promise.all([
    stdoutPromise,
    stderrTextPromise,
    proc.exited,
  ]);
  clearTimeout(timer);

  const rawFinal = (finalResultText || accumulated).trim();
  if (timedOut) {
    errorMsg = `Timed out after ${Math.round(timeoutMs / 1000)}s`;
  } else if (!rawFinal && exitCode !== 0) {
    errorMsg = stderrText.trim().slice(0, 400) || `Exited with code ${exitCode}`;
  }

  const fallbackText = rawFinal || (errorMsg ? `*(Agent error: ${errorMsg})*` : "*(No response produced)*");
  const parsed = parseFooter(fallbackText, defaultStance);

  return {
    text: fallbackText,
    cleanText: parsed.cleanText,
    stance: parsed.stance,
    position: parsed.position,
    remoteSessionId,
    tools,
    durationMs: Date.now() - started,
    error: errorMsg,
  };
}

export function buildRound1PeerPrompt(topic: string, cwd: string): string {
  return [
    `You are participating in a real-time 3-agent technical research council alongside Antigravity, Claude Code, and Codex.`,
    `Workspace directory: ${cwd}`,
    ``,
    `## Research Topic / Question`,
    topic,
    ``,
    `## Round 1 Instructions (Blind Primary-Source Research)`,
    `1. Investigate independently against **high-trust primary sources** — actual repository source code, official vendor documentation, specifications/RFCs, and first-party APIs/schemas — NOT secondary blog write-ups or unverified recall. Follow every claim back to the source that owns it.`,
    `2. Use read-only tools only (read files, search code, search official docs/web as needed). Do NOT modify, create, or delete any project files.`,
    `3. Form your own concrete engineering assessment before seeing any peer opinion, **citing the primary source for every factual claim** (exact \`path:line\`, symbol, or official doc URL/section).`,
    `4. Keep your response focused, high-signal, and concise (roughly 150-350 words unless code snippets are essential).`,
    `5. End your response with these EXACT two lines at the very bottom:`,
    `POSITION: <1-sentence summary of your recommended option/approach>`,
    `STANCE: PROPOSE`,
  ].join("\n");
}

export function buildDebateRoundPrompt(params: {
  agent: AgentId;
  topic: string;
  round: number;
  maxRounds: number;
  previousRoundTurns: Array<{
    speaker: AgentId | "human";
    speakerName: string;
    cleanText: string;
    position?: string;
    stance?: Stance;
  }>;
  interjections: string[];
}): string {
  const peerBlocks = params.previousRoundTurns
    .filter((t) => t.speaker !== params.agent)
    .map((t) => {
      const meta = t.position ? `\n> **Current Position:** ${t.position} (${t.stance || "PROPOSE"})` : "";
      return `### ${t.speakerName}${meta}\n\n${t.cleanText}`;
    })
    .join("\n\n---\n\n");

  const humanBlock =
    params.interjections.length > 0
      ? [
          ``,
          `## Live Human Guidance (High Priority)`,
          ...params.interjections.map((msg) => `- "${msg}"`),
        ].join("\n")
      : "";

  return [
    `## Council Round ${params.round} of ${params.maxRounds} — Primary-Source Cross-Examination`,
    `Topic: ${params.topic}`,
    humanBlock,
    ``,
    `Here are the latest findings and arguments from the other council members in Round ${params.round - 1}:`,
    ``,
    peerBlocks,
    ``,
    `## Instructions for Round ${params.round}`,
    `1. Address the other agents directly by name. Audit their claims against **primary sources** (repo source code, official docs, specs, first-party APIs) using read-only tools if needed (do NOT edit any files).`,
    `2. Challenge uncited assertions, secondary-source misconceptions, missing edge cases, or over-engineering — OR concede explicitly if another agent presented stronger primary-source evidence. Cite the owning source for every new factual claim.`,
    `3. Work toward converging on the single strongest recommendation grounded in verified primary sources.`,
    `4. Keep your rebuttal sharp and concise (120-280 words).`,
    `5. End your response with these EXACT two lines at the very bottom:`,
    `POSITION: <1-sentence summary of the specific option you now back>`,
    `STANCE: <AGREE if the council now aligns on primary-source-verified evidence with no blocking objections, or CHALLENGE if a substantive technical disagreement remains>`,
  ].join("\n");
}

export function buildSynthesisPrompt(topic: string, transcriptMd: string): string {
  return [
    `You are the lead synthesizer concluding a 3-agent primary-source technical council debate.`,
    `Topic: ${topic}`,
    ``,
    `Full debate transcript:`,
    transcriptMd,
    ``,
    `Write a clear, self-contained Markdown research synthesis citing each factual claim's primary source (\`path:line\`, symbol, or official doc URL/section):`,
    `1. **Recommended Option**: The winning approach and concrete implementation guidance.`,
    `2. **Primary-Source Evidence & Why It Won**: Verified facts from source code, official docs, and specs surfaced during cross-examination.`,
    `3. **Trade-offs / Dissent**: Rejected alternatives, caveats, or minority concerns worth noting.`,
    `4. **Sources**: Bullet list of the primary sources (repo files and official docs/specs) verified by the council.`,
  ].join("\n");
}
