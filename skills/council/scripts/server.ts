import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  AGENTS,
  ALL_AGENTS,
  type AgentId,
  type DebateSessionState,
  type DebateTurn,
  type Stance,
} from "./types";
import {
  buildRound1PeerPrompt,
  buildSynthesisPrompt,
  parseFooter,
  runAgentTurn,
} from "./runners";
import { renderDebateHtml } from "./ui";

const args = process.argv.slice(2);
const dirIdx = args.indexOf("--session-dir");
if (dirIdx === -1 || !args[dirIdx + 1]) {
  console.error("Usage: bun server.ts --session-dir <dir> [--port <port>]");
  process.exit(1);
}
const sessionDir = args[dirIdx + 1];
const portIdx = args.indexOf("--port");
const requestedPort = portIdx !== -1 && args[portIdx + 1] ? Number(args[portIdx + 1]) : 0;
const initConfig = JSON.parse(readFileSync(join(sessionDir, "init.json"), "utf-8")) as {
  sessionId: string;
  topic: string;
  cwd: string;
  mode: "coordinated" | "standalone";
  coordinator: AgentId;
  participants: AgentId[];
  maxRounds: number;
  transcriptMdPath: string;
  transcriptHtmlPath: string;
};

const now = Date.now();
const statuses: DebateSessionState["statuses"] = {} as any;
for (const a of ALL_AGENTS) {
  statuses[a] = {
    agent: a,
    role: a === initConfig.coordinator ? "coordinator" : "peer",
    state: "idle",
    activity: "Ready",
    updatedAt: now,
  };
}

const existingStatePath = join(sessionDir, "state.json");
const state: DebateSessionState = existsSync(existingStatePath)
  ? (JSON.parse(readFileSync(existingStatePath, "utf-8")) as DebateSessionState)
  : {
      sessionId: initConfig.sessionId,
      topic: initConfig.topic,
      cwd: initConfig.cwd,
      mode: initConfig.mode,
      coordinator: initConfig.coordinator,
      participants: initConfig.participants,
      currentRound: 0,
      maxRounds: initConfig.maxRounds,
      phase: "starting",
      consensusReached: false,
      statuses,
      turns: [],
      interjections: [],
      port: 0,
      url: "",
      transcriptMdPath: initConfig.transcriptMdPath,
      transcriptHtmlPath: initConfig.transcriptHtmlPath,
      createdAt: now,
      updatedAt: now,
    };

// Track how many turns each peer has already seen in its resumed CLI thread
const lastSeenTurnIndex: Record<AgentId, number> = {
  agy: 0,
  claude: 0,
  codex: 0,
};

const sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
const encoder = new TextEncoder();
let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
let idleShutdownTimer: ReturnType<typeof setTimeout> | null = null;

function resetShutdownTimer(ms = 20 * 60 * 1000) {
  if (idleShutdownTimer) clearTimeout(idleShutdownTimer);
  idleShutdownTimer = setTimeout(() => {
    process.exit(0);
  }, ms);
}
resetShutdownTimer();

export function generateMarkdownTranscript(s: DebateSessionState): string {
  const lines: string[] = [
    `# Agents Council Debate`,
    ``,
    `- **Topic:** ${s.topic}`,
    `- **Workspace:** \`${s.cwd}\``,
    `- **Coordinator:** ${AGENTS[s.coordinator].name} (\`${s.coordinator}\`)`,
    `- **Participants:** ${s.participants.map((p) => AGENTS[p].name).join(", ")}`,
    `- **Status:** ${s.phase}${s.consensusReached ? " (Consensus Reached)" : ""}`,
    `- **Date:** ${new Date(s.createdAt).toISOString()}`,
    ``,
  ];

  if (s.finalSummary) {
    lines.push(`## Final Council Verdict`, ``, s.finalSummary.trim(), ``, `---`, ``);
  }

  const rounds = new Map<number, DebateTurn[]>();
  for (const t of s.turns) {
    if (!rounds.has(t.round)) rounds.set(t.round, []);
    rounds.get(t.round)!.push(t);
  }

  for (const r of [...rounds.keys()].sort((a, b) => a - b)) {
    lines.push(
      r === 1
        ? `## Round 1 — Blind Independent Research`
        : `## Round ${r} — Cross-Examination & Convergence`,
      ``
    );
    for (const t of rounds.get(r)!) {
      const badge = t.stance ? ` · \`${t.stance}\`` : "";
      lines.push(`### ${t.speakerName}${badge}`);
      if (t.position) {
        lines.push(`> **Position:** ${t.position}`);
      }
      if (t.tools.length > 0) {
        lines.push(`> *Research actions (${t.tools.length}):* ${t.tools.slice(0, 8).join("; ")}`);
      }
      lines.push(``, (t.cleanText || t.text).trim(), ``);
    }
  }

  return lines.join("\n");
}

function persistFiles(writeStandaloneHtml = false) {
  state.updatedAt = Date.now();
  writeFileSync(join(sessionDir, "state.json"), JSON.stringify(state, null, 2), "utf-8");
  mkdirSync(dirname(state.transcriptMdPath), { recursive: true });
  writeFileSync(state.transcriptMdPath, generateMarkdownTranscript(state), "utf-8");
  if (writeStandaloneHtml) {
    mkdirSync(dirname(state.transcriptHtmlPath), { recursive: true });
    writeFileSync(state.transcriptHtmlPath, renderDebateHtml(state, true), "utf-8");
  }
}

function flushBroadcast() {
  broadcastTimer = null;
  state.updatedAt = Date.now();
  const payload = encoder.encode(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
  for (const client of sseClients) {
    try {
      client.enqueue(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function scheduleBroadcast(immediate = false) {
  if (immediate) {
    if (broadcastTimer) clearTimeout(broadcastTimer);
    flushBroadcast();
    return;
  }
  if (!broadcastTimer) {
    broadcastTimer = setTimeout(flushBroadcast, 80);
  }
}

function buildCatchupPromptForPeer(peer: AgentId, round: number): string {
  const startIdx = lastSeenTurnIndex[peer] || 0;
  const unseenTurns = state.turns
    .slice(startIdx)
    .filter((t) => t.speaker !== peer && t.speaker !== "human" && !t.streaming);

  const unseenBlocks = unseenTurns
    .map((t) => {
      const roundTag = `[Round ${t.round}] ${t.speakerName}`;
      const posLine = t.position
        ? `\n> **Position:** ${t.position} (${t.stance || "PROPOSE"})`
        : "";
      return `### ${roundTag}${posLine}\n\n${t.cleanText || t.text}`;
    })
    .join("\n\n---\n\n");

  const undeliveredHuman = state.interjections
    .filter((ij) => ij.deliveredInRound === round)
    .map((ij) => `- "${ij.text}"`);

  const humanSection =
    undeliveredHuman.length > 0
      ? `\n## Live Human Steer (High Priority)\n${undeliveredHuman.join("\n")}\n`
      : "";

  return [
    `## Council Round ${round} of ${state.maxRounds} — Real-Time Cross-Examination`,
    `Topic: ${state.topic}`,
    humanSection,
    `Here are the new arguments and findings from the other council members since your last turn:`,
    ``,
    unseenBlocks || "*(No new peer messages)*",
    ``,
    `## Your Instructions for Round ${round}`,
    `1. Engage directly with the other council members by name (e.g. @${AGENTS.agy.name}, @${AGENTS.claude.name}, @${AGENTS.codex.name}).`,
    `2. Audit disputed or uncited claims against **high-trust primary sources** (repo source code, official vendor docs, specs/RFCs, first-party APIs) using read-only tools — never secondary summaries (do NOT edit or create project files).`,
    `3. Challenge uncited assumptions, secondary-source misconceptions, blind spots, or unnecessary complexity — OR concede explicitly where a peer's primary-source evidence is stronger. Cite the owning source (\`path:line\` or official URL) for every factual claim.`,
    `4. Keep your response focused and high-signal (120-280 words).`,
    `5. End your response with these EXACT two lines at the very bottom:`,
    `POSITION: <1-sentence summary of the specific option/design you now back>`,
    `STANCE: <AGREE if the council has converged on primary-source-verified evidence with no blocking disagreement, or CHALLENGE if a substantive technical point still needs debate>`,
  ].join("\n");
}

async function runPeersInParallel(peers: AgentId[], round: number): Promise<DebateTurn[]> {
  // Capture snapshot length BEFORE adding this parallel wave's placeholders
  const snapshotBeforeWave = state.turns.length;

  const placeholders: Record<AgentId, DebateTurn> = {} as any;
  for (const peer of peers) {
    const turn: DebateTurn = {
      id: `r${round}-${peer}-${Date.now()}`,
      round,
      speaker: peer,
      speakerName: AGENTS[peer].name,
      role: peer === state.coordinator ? "coordinator" : "peer",
      text: "",
      cleanText: "",
      tools: [],
      streaming: true,
      startedAt: Date.now(),
    };
    placeholders[peer] = turn;
    state.turns.push(turn);
    state.statuses[peer].state = "thinking";
    state.statuses[peer].activity = `Starting Round ${round}...`;
  }
  scheduleBroadcast(true);

  const results = await Promise.all(
    peers.map(async (peer) => {
      const turn = placeholders[peer];
      const prompt =
        round === 1
          ? buildRound1PeerPrompt(state.topic, state.cwd)
          : buildCatchupPromptForPeer(peer, round);

      // Update lastSeenTurnIndex to the snapshot before this parallel wave,
      // plus once this wave finishes we only exclude `peer` itself on future catchups
      const res = await runAgentTurn({
        agent: peer,
        prompt,
        cwd: state.cwd,
        sessionDir,
        round,
        remoteSessionId: state.statuses[peer].remoteSessionId,
        callbacks: {
          onSessionId: (sid) => {
            state.statuses[peer].remoteSessionId = sid;
          },
          onStatus: (st, act) => {
            state.statuses[peer].state = st;
            state.statuses[peer].activity = act;
            state.statuses[peer].updatedAt = Date.now();
            scheduleBroadcast(false);
          },
          onTool: (toolLabel) => {
            turn.tools = [...turn.tools, toolLabel];
            scheduleBroadcast(false);
          },
          onDelta: (_delta, fullSoFar) => {
            turn.text = fullSoFar;
            scheduleBroadcast(false);
          },
        },
      });

      lastSeenTurnIndex[peer] = snapshotBeforeWave;

      turn.text = res.text;
      turn.cleanText = res.cleanText;
      turn.stance = res.stance;
      turn.position = res.position;
      turn.tools = res.tools;
      turn.streaming = false;
      turn.completedAt = Date.now();
      turn.durationMs = res.durationMs;
      turn.error = res.error;

      state.statuses[peer].state = res.error ? "error" : "done";
      state.statuses[peer].activity = res.error
        ? `Error: ${res.error.slice(0, 60)}`
        : `Completed Round ${round}`;
      state.statuses[peer].stance = res.stance;
      state.statuses[peer].position = res.position;
      state.statuses[peer].updatedAt = Date.now();

      persistFiles(false);
      scheduleBroadcast(true);
      return turn;
    })
  );

  return results;
}

function recordCoordinatorTurn(round: number, rawTake: string, defaultStance: Stance): DebateTurn {
  const parsed = parseFooter(rawTake, defaultStance);
  const turn: DebateTurn = {
    id: `r${round}-${state.coordinator}-${Date.now()}`,
    round,
    speaker: state.coordinator,
    speakerName: AGENTS[state.coordinator].name,
    role: "coordinator",
    text: rawTake,
    cleanText: parsed.cleanText,
    stance: parsed.stance,
    position: parsed.position,
    tools: [],
    streaming: false,
    startedAt: Date.now(),
    completedAt: Date.now(),
  };
  state.turns.push(turn);
  state.statuses[state.coordinator].state = "done";
  state.statuses[state.coordinator].activity = `Posted Round ${round} position`;
  state.statuses[state.coordinator].stance = parsed.stance;
  state.statuses[state.coordinator].position = parsed.position;
  state.statuses[state.coordinator].updatedAt = Date.now();
  return turn;
}

function consumeInterjectionsForRound(round: number): string[] {
  const pending: string[] = [];
  for (const ij of state.interjections) {
    if (!ij.deliveredInRound) {
      ij.deliveredInRound = round;
      pending.push(ij.text);
    }
  }
  return pending;
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: requestedPort,
  idleTimeout: 255,
  async fetch(req, srv) {
    resetShutdownTimer();
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/") {
      return new Response(renderDebateHtml(state, false), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      return Response.json(state);
    }

    if (req.method === "GET" && url.pathname === "/api/markdown") {
      return new Response(generateMarkdownTranscript(state), {
        headers: { "Content-Type": "text/markdown; charset=utf-8" },
      });
    }

    if (req.method === "GET" && url.pathname === "/events") {
      srv.timeout(req, 0);
      let ctrlRef: ReadableStreamDefaultController<Uint8Array> | null = null;
      let pingInterval: ReturnType<typeof setInterval> | null = null;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          ctrlRef = controller;
          sseClients.add(controller);
          controller.enqueue(
            encoder.encode(`event: state\ndata: ${JSON.stringify(state)}\n\n`)
          );
          pingInterval = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(`: ping\n\n`));
            } catch {
              if (pingInterval) clearInterval(pingInterval);
              sseClients.delete(controller);
            }
          }, 15_000);
        },
        cancel() {
          if (pingInterval) clearInterval(pingInterval);
          if (ctrlRef) sseClients.delete(ctrlRef);
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    if (req.method === "POST" && url.pathname === "/api/interject") {
      const body = (await req.json()) as { text?: string };
      const text = String(body?.text || "").trim();
      if (!text) return Response.json({ ok: false, error: "Empty text" }, { status: 400 });

      const targetRound = Math.max(1, state.currentRound);
      state.interjections.push({
        id: `ij-${Date.now()}`,
        text,
        createdAt: Date.now(),
      });
      state.turns.push({
        id: `human-${Date.now()}`,
        round: targetRound,
        speaker: "human",
        speakerName: "You (Live Steer)",
        role: "human",
        text,
        cleanText: text,
        tools: [],
        streaming: false,
        startedAt: Date.now(),
        completedAt: Date.now(),
      });
      persistFiles(false);
      scheduleBroadcast(true);
      return Response.json({ ok: true });
    }

    // Coordinated Mode Round 1: Coordinator posts blind Round 1 take, Peers run Round 1 in parallel
    if (req.method === "POST" && url.pathname === "/api/start") {
      srv.timeout(req, 0);
      const body = (await req.json()) as { coordinatorTake: string };
      state.currentRound = 1;
      state.phase = "debating";

      // Run peers first or record coordinator after capturing blind index so peers don't see coordinator R1 during R1!
      const peers = state.participants.filter((a) => a !== state.coordinator);
      const peerPromise = runPeersInParallel(peers, 1);

      // Post Coordinator's blind Round 1 card to the UI right away (peers already built their blind R1 prompt!)
      if (body.coordinatorTake && body.coordinatorTake.trim()) {
        recordCoordinatorTurn(1, body.coordinatorTake.trim(), "PROPOSE");
        persistFiles(false);
        scheduleBroadcast(true);
      }

      const peerTurns = await peerPromise;
      // Ensure peers see Coordinator's Round 1 turn on Round 2 catchup!
      for (const p of peers) {
        lastSeenTurnIndex[p] = 0;
      }

      state.phase = "awaiting_coordinator";
      state.statuses[state.coordinator].state = "thinking";
      state.statuses[state.coordinator].activity =
        "Reviewing Round 1 findings & preparing Round 2 cross-examination...";
      persistFiles(false);
      scheduleBroadcast(true);

      const pendingInterjections = state.interjections
        .filter((ij) => !ij.deliveredInRound)
        .map((ij) => ij.text);

      return Response.json({
        ok: true,
        sessionId: state.sessionId,
        url: state.url,
        round: 1,
        maxRounds: state.maxRounds,
        transcriptMdPath: state.transcriptMdPath,
        peers: peerTurns.map((t) => ({
          agent: t.speaker,
          name: t.speakerName,
          stance: t.stance,
          position: t.position,
          response: t.cleanText,
          toolsUsed: t.tools.length,
        })),
        pendingInterjections,
      });
    }

    // Coordinated Mode Round 2..N
    if (req.method === "POST" && url.pathname === "/api/round") {
      srv.timeout(req, 0);
      const body = (await req.json()) as { coordinatorTake: string };
      const round = state.currentRound + 1;
      state.currentRound = round;
      state.phase = "debating";

      consumeInterjectionsForRound(round);
      const coordTurn = recordCoordinatorTurn(round, body.coordinatorTake.trim(), "CHALLENGE");
      persistFiles(false);
      scheduleBroadcast(true);

      const peers = state.participants.filter((a) => a !== state.coordinator);
      const peerTurns = await runPeersInParallel(peers, round);
      // Mark all turns up to BEFORE peerTurns as seen, so next round each peer only sees the OTHER peer's R(round) + Coordinator's R(round+1)
      const coordIdxPlusOne = state.turns.findIndex((t) => t.id === coordTurn.id) + 1;
      for (const p of peers) {
        lastSeenTurnIndex[p] = coordIdxPlusOne;
      }

      const allPeersAgreed = peerTurns.every((t) => t.stance === "AGREE");
      const unanimousAgree = allPeersAgreed && coordTurn.stance === "AGREE";
      if (allPeersAgreed) {
        state.consensusReached = true;
      }

      state.phase = state.consensusReached ? "consensus" : "awaiting_coordinator";
      state.statuses[state.coordinator].state = "thinking";
      state.statuses[state.coordinator].activity =
        allPeersAgreed || round >= state.maxRounds
          ? "Synthesizing Final Council Verdict..."
          : `Reviewing Round ${round} & preparing Round ${round + 1}...`;
      persistFiles(false);
      scheduleBroadcast(true);

      const pendingInterjections = state.interjections
        .filter((ij) => !ij.deliveredInRound)
        .map((ij) => ij.text);

      return Response.json({
        ok: true,
        sessionId: state.sessionId,
        url: state.url,
        round,
        maxRounds: state.maxRounds,
        allPeersAgreed,
        unanimousAgree,
        consensusReached: state.consensusReached,
        shouldFinish: allPeersAgreed || round >= state.maxRounds,
        peers: peerTurns.map((t) => ({
          agent: t.speaker,
          name: t.speakerName,
          stance: t.stance,
          position: t.position,
          response: t.cleanText,
          toolsUsed: t.tools.length,
        })),
        pendingInterjections,
      });
    }

    // Coordinated Mode Finish
    if (req.method === "POST" && url.pathname === "/api/finish") {
      const body = (await req.json()) as { summary: string; consensusReached?: boolean };
      state.finalSummary = String(body.summary || "").trim();
      if (typeof body.consensusReached === "boolean") {
        state.consensusReached = body.consensusReached;
      }
      state.phase = "finished";
      for (const p of state.participants) {
        state.statuses[p].state = "done";
        state.statuses[p].activity = state.consensusReached
          ? "Consensus reached ✓"
          : "Debate concluded ✓";
      }
      persistFiles(true);
      scheduleBroadcast(true);
      // Keep live server up for 10 minutes so open browser tabs remain interactive, then exit cleanly
      resetShutdownTimer(10 * 60 * 1000);

      return Response.json({
        ok: true,
        sessionId: state.sessionId,
        url: state.url,
        consensusReached: state.consensusReached,
        transcriptMdPath: state.transcriptMdPath,
        transcriptHtmlPath: state.transcriptHtmlPath,
      });
    }

    // Standalone Mode: All 3 agents run autonomously from CLI
    if (req.method === "POST" && url.pathname === "/api/auto") {
      srv.timeout(req, 0);
      state.currentRound = 1;
      state.phase = "debating";
      await runPeersInParallel(state.participants, 1);
      for (const p of state.participants) lastSeenTurnIndex[p] = 0;

      while (state.currentRound < state.maxRounds) {
        const nextRound = state.currentRound + 1;
        state.currentRound = nextRound;
        consumeInterjectionsForRound(nextRound);
        const beforeWave = state.turns.length;
        const waveTurns = await runPeersInParallel(state.participants, nextRound);
        for (const p of state.participants) lastSeenTurnIndex[p] = beforeWave;

        if (waveTurns.every((t) => t.stance === "AGREE")) {
          state.consensusReached = true;
          state.phase = "consensus";
          scheduleBroadcast(true);
          break;
        }
      }

      // Ask lead coordinator CLI to write final synthesis
      const lead = state.coordinator;
      state.statuses[lead].state = "streaming";
      state.statuses[lead].activity = "Writing Final Council Verdict...";
      scheduleBroadcast(true);

      const synthRes = await runAgentTurn({
        agent: lead,
        prompt: buildSynthesisPrompt(state.topic, generateMarkdownTranscript(state)),
        cwd: state.cwd,
        sessionDir,
        round: state.currentRound + 1,
        remoteSessionId: state.statuses[lead].remoteSessionId,
        callbacks: {
          onSessionId: (sid) => {
            state.statuses[lead].remoteSessionId = sid;
          },
          onStatus: (st, act) => {
            state.statuses[lead].state = st;
            state.statuses[lead].activity = act;
            scheduleBroadcast(false);
          },
          onTool: () => {},
          onDelta: (_d, full) => {
            state.finalSummary = full;
            scheduleBroadcast(false);
          },
        },
      });

      state.finalSummary = synthRes.cleanText || synthRes.text;
      state.phase = "finished";
      for (const p of state.participants) {
        state.statuses[p].state = "done";
        state.statuses[p].activity = state.consensusReached
          ? "Consensus reached ✓"
          : "Debate concluded ✓";
      }
      persistFiles(true);
      scheduleBroadcast(true);
      resetShutdownTimer(10 * 60 * 1000);

      return Response.json({
        ok: true,
        sessionId: state.sessionId,
        url: state.url,
        roundsRun: state.currentRound,
        consensusReached: state.consensusReached,
        finalSummary: state.finalSummary,
        transcriptMdPath: state.transcriptMdPath,
        transcriptHtmlPath: state.transcriptHtmlPath,
      });
    }

    return new Response("Not Found", { status: 404 });
  },
});

state.port = server.port ?? 0;
state.url = `http://127.0.0.1:${state.port}`;
persistFiles(false);
writeFileSync(
  join(sessionDir, "server.json"),
  JSON.stringify({ port: state.port, url: state.url, pid: process.pid }, null, 2),
  "utf-8"
);
