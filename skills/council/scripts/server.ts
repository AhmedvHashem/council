import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type DebateSessionState,
  type DebateTurn,
  type SeatConfig,
  type Stance,
} from "./types";
import {
  buildRound1SeatPrompt,
  parseFooter,
  runCliSeatTurn,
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
  coordinatorSeatId: string;
  seats: SeatConfig[];
  maxRounds: number;
  transcriptMdPath: string;
  transcriptHtmlPath: string;
};

const now = Date.now();
const initialStatuses: DebateSessionState["statuses"] = {};
for (const seat of initConfig.seats) {
  initialStatuses[seat.seatId] = {
    seatId: seat.seatId,
    kind: seat.kind,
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
      coordinatorSeatId: initConfig.coordinatorSeatId,
      seats: initConfig.seats,
      currentRound: 0,
      maxRounds: initConfig.maxRounds,
      phase: "starting",
      consensusReached: false,
      statuses: initialStatuses,
      turns: [],
      interjections: [],
      port: 0,
      url: "",
      transcriptMdPath: initConfig.transcriptMdPath,
      transcriptHtmlPath: initConfig.transcriptHtmlPath,
      createdAt: now,
      updatedAt: now,
    };

const seatMap = new Map<string, SeatConfig>(
  state.seats.map((s) => [s.seatId, s])
);

// Track exact turn IDs each seat has already received in prior prompts
const seenTurnIds = new Map<string, Set<string>>();
for (const s of state.seats) {
  seenTurnIds.set(s.seatId, new Set<string>());
}

let activeCliWavePromise: Promise<DebateTurn[]> | null = null;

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

function getCoordinatorSeat(): SeatConfig {
  return seatMap.get(state.coordinatorSeatId) || state.seats[0];
}

export function generateMarkdownTranscript(s: DebateSessionState): string {
  const coord = s.seats.find((x) => x.seatId === s.coordinatorSeatId) || s.seats[0];
  const lines: string[] = [
    `# Agents Council Debate`,
    ``,
    `- **Topic:** ${s.topic}`,
    `- **Workspace:** \`${s.cwd}\``,
    `- **Coordinator:** ${coord.label} (\`${coord.seatId}\`)`,
    `- **Seats (${s.seats.length}):** ${s.seats
      .map((p) => `${p.label} [${p.kind}]`)
      .join(", ")}`,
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
        ? `## Round 1 — Blind Primary-Source Research`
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
        lines.push(
          `> *Research actions (${t.tools.length}):* ${t.tools.slice(0, 8).join("; ")}`
        );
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

function buildCatchupPromptForSeat(seat: SeatConfig, round: number): string {
  const seen = seenTurnIds.get(seat.seatId)!;
  const unseenTurns = state.turns.filter(
    (t) =>
      t.speaker !== seat.seatId &&
      t.speaker !== "human" &&
      !t.streaming &&
      !seen.has(t.id)
  );
  for (const t of unseenTurns) {
    seen.add(t.id);
  }

  const unseenBlocks = unseenTurns
    .map((t) => {
      const roundTag = `[Round ${t.round}] ${t.speakerName}`;
      const posLine = t.position
        ? `\n> **Position:** ${t.position} (${t.stance || "PROPOSE"})`
        : "";
      return `### ${roundTag}${posLine}\n\n${t.cleanText || t.text}`;
    })
    .join("\n\n---\n\n");

  const roundHumanSteers = state.interjections
    .filter((ij) => ij.deliveredInRound === round)
    .map((ij) => `- "${ij.text}"`);

  const humanSection =
    roundHumanSteers.length > 0
      ? `\n## Live Human Steer (High Priority)\n${roundHumanSteers.join("\n")}\n`
      : "";

  const otherNames = state.seats
    .filter((s) => s.seatId !== seat.seatId)
    .map((s) => `@${s.label}`)
    .join(", ");

  return [
    `## Council Round ${round} of ${state.maxRounds} — Real-Time Primary-Source Cross-Examination`,
    `You are **${seat.label}** in a ${state.seats.length}-seat council.`,
    `Topic: ${state.topic}`,
    humanSection,
    `Here are the new arguments and findings from the other council members since your last turn:`,
    ``,
    unseenBlocks || "*(No new peer messages)*",
    ``,
    `## Your Instructions for Round ${round}`,
    `1. Engage directly with the other council members by name (${otherNames}).`,
    `2. Audit disputed or uncited claims against **high-trust primary sources** (repo source code, official vendor docs, specs/RFCs, first-party APIs) using read-only tools — never secondary summaries (do NOT edit or create project files).`,
    `3. Challenge uncited assumptions, secondary-source misconceptions, blind spots, or unnecessary complexity — OR concede explicitly where a peer's primary-source evidence is stronger. Cite the owning source (\`path:line\` or official URL) for every factual claim.`,
    `4. Keep your response focused and high-signal (120-280 words).`,
    `5. End your response with these EXACT two lines at the very bottom:`,
    `POSITION: <1-sentence summary of the specific option/design you now back>`,
    `STANCE: <AGREE if the entire council has converged on primary-source-verified evidence with no blocking disagreement, or CHALLENGE if a substantive technical point still needs debate>`,
  ].join("\n");
}

function recordCompletedTurn(
  seat: SeatConfig,
  round: number,
  rawTake: string,
  defaultStance: Stance,
  tools: string[] = []
): DebateTurn {
  const parsed = parseFooter(rawTake, defaultStance);
  let turn = state.turns.find((t) => t.round === round && t.speaker === seat.seatId);
  if (!turn) {
    turn = {
      id: `r${round}-${seat.seatId}-${Date.now()}`,
      round,
      speaker: seat.seatId,
      speakerName: seat.label,
      role: seat.kind,
      text: rawTake,
      cleanText: parsed.cleanText,
      stance: parsed.stance,
      position: parsed.position,
      tools,
      streaming: false,
      startedAt: Date.now(),
      completedAt: Date.now(),
    };
    state.turns.push(turn);
  } else {
    turn.text = rawTake;
    turn.cleanText = parsed.cleanText;
    turn.stance = parsed.stance;
    turn.position = parsed.position;
    if (tools.length > 0) turn.tools = tools;
    turn.streaming = false;
    turn.completedAt = Date.now();
    turn.durationMs = turn.completedAt - turn.startedAt;
  }

  state.statuses[seat.seatId].state = "done";
  state.statuses[seat.seatId].activity = `Completed Round ${round}`;
  state.statuses[seat.seatId].stance = parsed.stance;
  state.statuses[seat.seatId].position = parsed.position;
  state.statuses[seat.seatId].updatedAt = Date.now();
  return turn;
}

function startCliSeatsBackground(
  cliSeats: SeatConfig[],
  promptsBySeat: Map<string, string>,
  round: number
): Promise<DebateTurn[]> {
  if (cliSeats.length === 0) return Promise.resolve([]);

  const placeholders = new Map<string, DebateTurn>();
  for (const seat of cliSeats) {
    const turn: DebateTurn = {
      id: `r${round}-${seat.seatId}-${Date.now()}`,
      round,
      speaker: seat.seatId,
      speakerName: seat.label,
      role: "cli",
      text: "",
      cleanText: "",
      tools: [],
      streaming: true,
      startedAt: Date.now(),
    };
    placeholders.set(seat.seatId, turn);
    state.turns.push(turn);
    state.statuses[seat.seatId].state = "thinking";
    state.statuses[seat.seatId].activity = `Starting Round ${round}...`;
  }
  scheduleBroadcast(true);

  return Promise.all(
    cliSeats.map(async (seat) => {
      const turn = placeholders.get(seat.seatId)!;
      const prompt = promptsBySeat.get(seat.seatId)!;
      const res = await runCliSeatTurn({
        seat,
        prompt,
        cwd: state.cwd,
        sessionDir,
        round,
        remoteSessionId: state.statuses[seat.seatId].remoteSessionId,
        callbacks: {
          onSessionId: (sid) => {
            state.statuses[seat.seatId].remoteSessionId = sid;
          },
          onStatus: (st, act) => {
            state.statuses[seat.seatId].state = st;
            state.statuses[seat.seatId].activity = act;
            state.statuses[seat.seatId].updatedAt = Date.now();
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

      turn.text = res.text;
      turn.cleanText = res.cleanText;
      turn.stance = res.stance;
      turn.position = res.position;
      turn.tools = res.tools;
      turn.streaming = false;
      turn.completedAt = Date.now();
      turn.durationMs = res.durationMs;
      turn.error = res.error;

      state.statuses[seat.seatId].state = res.error ? "error" : "done";
      state.statuses[seat.seatId].activity = res.error
        ? `Error: ${res.error.slice(0, 60)}`
        : `Completed Round ${round}`;
      state.statuses[seat.seatId].stance = res.stance;
      state.statuses[seat.seatId].position = res.position;
      state.statuses[seat.seatId].updatedAt = Date.now();

      persistFiles(false);
      scheduleBroadcast(true);
      return turn;
    })
  );
}

function buildRoundSummaryResponse() {
  const round = state.currentRound;
  const coordSeat = getCoordinatorSeat();
  const roundTurns = state.turns.filter(
    (t) => t.round === round && t.speaker !== "human"
  );
  const peerTurns = roundTurns.filter((t) => t.speaker !== coordSeat.seatId);
  const coordTurn = roundTurns.find((t) => t.speaker === coordSeat.seatId);

  const pendingNativeSeats = state.seats
    .filter((s) => s.kind === "native")
    .filter((s) => {
      const t = roundTurns.find((x) => x.speaker === s.seatId);
      return !t || t.streaming;
    })
    .map((s) => s.seatId);

  const allPeersDone =
    pendingNativeSeats.length === 0 && peerTurns.every((t) => !t.streaming);
  const allPeersAgreed =
    allPeersDone &&
    peerTurns.length > 0 &&
    peerTurns.every((t) => t.stance === "AGREE");
  const unanimousAgree = allPeersAgreed && coordTurn?.stance === "AGREE";

  if (round >= 2 && allPeersAgreed) {
    state.consensusReached = true;
  }

  const shouldFinish =
    (round >= 2 && allPeersAgreed) || round >= state.maxRounds;

  if (allPeersDone) {
    state.phase = state.consensusReached ? "consensus" : "awaiting_coordinator";
    state.statuses[coordSeat.seatId].state = "thinking";
    state.statuses[coordSeat.seatId].activity = shouldFinish
      ? "Synthesizing Final Council Verdict..."
      : `Reviewing Round ${round} & preparing Round ${round + 1}...`;
    persistFiles(false);
    scheduleBroadcast(true);
  }

  const pendingInterjections = state.interjections
    .filter((ij) => !ij.deliveredInRound)
    .map((ij) => ij.text);

  return {
    ok: true,
    sessionId: state.sessionId,
    url: state.url,
    round,
    maxRounds: state.maxRounds,
    pendingNativeSeats,
    allPeersAgreed,
    unanimousAgree,
    consensusReached: state.consensusReached,
    shouldFinish,
    transcriptMdPath: state.transcriptMdPath,
    peers: peerTurns.map((t) => ({
      seatId: t.speaker,
      name: t.speakerName,
      role: t.role,
      stance: t.stance,
      position: t.position,
      response: t.cleanText,
      toolsUsed: t.tools.length,
    })),
    pendingInterjections,
  };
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

    // Begin Round R: posts Coordinator's Round R take, prepares Native seat prompts, and kicks off CLI seats concurrently
    if (req.method === "POST" && url.pathname === "/api/begin-round") {
      srv.timeout(req, 0);
      if (activeCliWavePromise) {
        await activeCliWavePromise;
      }

      const body = (await req.json()) as { coordinatorTake: string; wait?: boolean };
      const round = state.currentRound + 1;
      state.currentRound = round;
      state.phase = "debating";

      consumeInterjectionsForRound(round);

      const coordSeat = getCoordinatorSeat();
      const nativeSeats = state.seats.filter((s) => s.kind === "native");
      const cliSeats = state.seats.filter((s) => s.kind === "cli");
      const allLabels = state.seats.map((s) => s.label);
      const promptsBySeat = new Map<string, string>();

      if (round === 1) {
        // Round 1 is blind: build peer prompts BEFORE recording Coordinator's Round 1 turn
        for (const s of [...nativeSeats, ...cliSeats]) {
          promptsBySeat.set(
            s.seatId,
            buildRound1SeatPrompt(state.topic, state.cwd, s.label, allLabels)
          );
        }
        recordCompletedTurn(coordSeat, 1, body.coordinatorTake.trim(), "PROPOSE");
      } else {
        // Round >= 2: record Coordinator's new turn FIRST so peers cross-examine it along with peers' Round R-1 turns
        recordCompletedTurn(coordSeat, round, body.coordinatorTake.trim(), "CHALLENGE");
        for (const s of [...nativeSeats, ...cliSeats]) {
          promptsBySeat.set(s.seatId, buildCatchupPromptForSeat(s, round));
        }
      }

      // Create streaming placeholder cards in the Browser Debate Room for native subagents
      for (const ns of nativeSeats) {
        state.turns.push({
          id: `r${round}-${ns.seatId}-${Date.now()}`,
          round,
          speaker: ns.seatId,
          speakerName: ns.label,
          role: "native",
          text: "",
          cleanText: "",
          tools: [],
          streaming: true,
          startedAt: Date.now(),
        });
        state.statuses[ns.seatId].state = "thinking";
        state.statuses[ns.seatId].activity = `Running native subagent (Round ${round})...`;
        state.statuses[ns.seatId].updatedAt = Date.now();
      }

      persistFiles(false);
      scheduleBroadcast(true);

      // Start CLI seats concurrently in the background
      activeCliWavePromise = startCliSeatsBackground(cliSeats, promptsBySeat, round);

      if (body.wait && nativeSeats.length === 0) {
        await activeCliWavePromise;
        activeCliWavePromise = null;
        return Response.json(buildRoundSummaryResponse());
      }

      return Response.json({
        ok: true,
        sessionId: state.sessionId,
        url: state.url,
        round,
        maxRounds: state.maxRounds,
        nativeTasks: nativeSeats.map((ns) => ({
          seatId: ns.seatId,
          label: ns.label,
          provider: ns.provider,
          model: ns.model,
          modelAlias: ns.modelAlias,
          prompt: promptsBySeat.get(ns.seatId)!,
        })),
        cliSeatsRunning: cliSeats.map((cs) => ({
          seatId: cs.seatId,
          label: cs.label,
          provider: cs.provider,
          model: cs.model,
        })),
      });
    }

    // Relay a Native Subagent's completed Round R turn into the Browser Debate Room
    if (req.method === "POST" && url.pathname === "/api/post-turn") {
      srv.timeout(req, 0);
      const body = (await req.json()) as {
        seatId: string;
        take: string;
        tools?: string[];
        wait?: boolean;
      };
      const seat = seatMap.get(String(body.seatId || "").trim());
      if (!seat) {
        return Response.json(
          { ok: false, error: `Unknown seatId "${body.seatId}". Valid: ${[...seatMap.keys()].join(", ")}` },
          { status: 400 }
        );
      }
      const round = Math.max(1, state.currentRound);
      const defaultStance: Stance = round === 1 ? "PROPOSE" : "CHALLENGE";
      recordCompletedTurn(seat, round, String(body.take || "").trim(), defaultStance, body.tools || []);
      persistFiles(false);
      scheduleBroadcast(true);

      if (body.wait) {
        if (activeCliWavePromise) {
          await activeCliWavePromise;
          activeCliWavePromise = null;
        }
        return Response.json(buildRoundSummaryResponse());
      }

      return Response.json({
        ok: true,
        seatId: seat.seatId,
        round,
        stance: state.statuses[seat.seatId].stance,
        position: state.statuses[seat.seatId].position,
      });
    }

    // Join / await all running CLI seats and return the full Round R outcome
    if (req.method === "POST" && url.pathname === "/api/await-round") {
      srv.timeout(req, 0);
      if (activeCliWavePromise) {
        await activeCliWavePromise;
        activeCliWavePromise = null;
      }
      return Response.json(buildRoundSummaryResponse());
    }

    // Conclude council and publish final verdict
    if (req.method === "POST" && url.pathname === "/api/finish") {
      if (activeCliWavePromise) {
        await activeCliWavePromise;
        activeCliWavePromise = null;
      }
      const body = (await req.json()) as { summary: string; consensusReached?: boolean };
      state.finalSummary = String(body.summary || "").trim();
      if (typeof body.consensusReached === "boolean") {
        state.consensusReached = body.consensusReached;
      }
      state.phase = "finished";
      for (const s of state.seats) {
        state.statuses[s.seatId].state = "done";
        state.statuses[s.seatId].activity = state.consensusReached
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
        consensusReached: state.consensusReached,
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
