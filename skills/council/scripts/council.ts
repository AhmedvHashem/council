import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { ALL_AGENTS, AGENTS, type AgentId } from "./types";

const SCRIPTS_DIR = import.meta.dir;
const COUNCIL_HOME = join(homedir(), ".council");
const SESSIONS_DIR = join(COUNCIL_HOME, "sessions");
const DEBATES_DIR = join(COUNCIL_HOME, "debates");

function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return join(homedir(), p.slice(2));
  }
  return p;
}

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 42) || "debate"
  );
}

function readTextInput(
  flags: Record<string, string | boolean>,
  fileFlag: string,
  inlineFlag: string
): string {
  const fPath = flags[fileFlag];
  if (typeof fPath === "string" && fPath) {
    return readFileSync(resolve(expandHome(fPath)), "utf-8");
  }
  const inline = flags[inlineFlag];
  if (typeof inline === "string") {
    return inline;
  }
  return "";
}

function openBrowser(url: string) {
  try {
    if (process.platform === "win32") {
      Bun.spawn(["cmd", "/c", "start", "", url], {
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
    } else if (process.platform === "darwin") {
      Bun.spawn(["open", url], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
    } else {
      Bun.spawn(["xdg-open", url], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
    }
  } catch {}
}

async function spawnDetachedServer(
  sessionDir: string
): Promise<{ port: number; url: string; pid: number }> {
  const serverScript = join(SCRIPTS_DIR, "server.ts");
  const serverJsonPath = join(sessionDir, "server.json");
  const bunBin = process.execPath || "bun";

  if (process.platform === "win32") {
    const psCmd = `Start-Process -FilePath '${bunBin.replace(/'/g, "''")}' -ArgumentList @('${serverScript.replace(/'/g, "''")}', '--session-dir', '${sessionDir.replace(/'/g, "''")}') -WindowStyle Hidden`;
    const launcher = Bun.spawn(["powershell", "-NoProfile", "-Command", psCmd], {
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    });
    await launcher.exited;
  } else {
    const child = Bun.spawn([bunBin, serverScript, "--session-dir", sessionDir], {
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    });
    child.unref();
  }

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (existsSync(serverJsonPath)) {
      try {
        const info = JSON.parse(readFileSync(serverJsonPath, "utf-8"));
        if (info?.url) return info;
      } catch {}
    }
    await Bun.sleep(120);
  }
  throw new Error("Timed out waiting for Council Live Debate Room server to start.");
}

function getServerInfo(sessionId: string): { port: number; url: string; sessionDir: string } {
  const sessionDir = join(SESSIONS_DIR, sessionId);
  const serverJsonPath = join(sessionDir, "server.json");
  if (!existsSync(serverJsonPath)) {
    throw new Error(`Session not found or server not running: ${sessionId}`);
  }
  const info = JSON.parse(readFileSync(serverJsonPath, "utf-8"));
  return { port: info.port, url: info.url, sessionDir };
}

function validateAgent(val: unknown, fallback: AgentId = "agy"): AgentId {
  const s = String(val || "").toLowerCase().trim();
  if (s === "antigravity" || s === "agy") return "agy";
  if (s === "claude" || s === "claude-code") return "claude";
  if (s === "codex") return "codex";
  return fallback;
}

function installGlobalCliShim() {
  const binDir = join(homedir(), ".local", "bin");
  mkdirSync(binDir, { recursive: true });
  const entry = join(SCRIPTS_DIR, "council.ts");
  const bunBin = process.execPath || "bun";

  if (process.platform === "win32") {
    const cmdPath = join(binDir, "council.cmd");
    writeFileSync(cmdPath, `@echo off\r\n"${bunBin}" "${entry}" %*\r\n`, "utf-8");
    console.log(`Installed Windows CLI shim: ${cmdPath}`);
  } else {
    const shPath = join(binDir, "council");
    writeFileSync(shPath, `#!/usr/bin/env sh\nexec "${bunBin}" "${entry}" "$@"\n`, "utf-8");
    chmodSync(shPath, 0o755);
    console.log(`Installed CLI shim: ${shPath}`);
  }
}

function printHelp() {
  console.log(`Council — Real-Time 3-Agent Debate Orchestrator (Antigravity + Claude Code + Codex)

Usage:
  1. Coordinated mode (driven turn-by-turn by whichever agent you are currently using):
     council start  --coordinator <agy|claude|codex> --topic "<question>" --take-file <file> [--cwd <dir>] [--max-rounds 3] [--no-open]
     council round  --session <id> --take-file <file>
     council finish --session <id> --summary-file <file> [--save-to <repo-doc.md>] [--consensus true|false]

  2. Standalone mode (spawns all 3 agents autonomously from your terminal):
     council ask "<question>" [--lead <agy|claude|codex>] [--cwd <dir>] [--max-rounds 3] [--save-to <repo-doc.md>] [--no-open] [--json]

  3. Utilities:
     council status --session <id>
     council install-cli
`);
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const sub = positional[0];

  if (!sub || sub === "help" || flags.help) {
    printHelp();
    return;
  }

  if (sub === "install-cli") {
    installGlobalCliShim();
    return;
  }

  mkdirSync(SESSIONS_DIR, { recursive: true });
  mkdirSync(DEBATES_DIR, { recursive: true });

  if (sub === "start") {
    const coordinator = validateAgent(flags.coordinator, "agy");
    const topic = String(flags.topic || positional.slice(1).join(" ") || "").trim();
    if (!topic) {
      console.error("Error: --topic is required for `council start`.");
      process.exit(1);
    }
    const coordinatorTake = readTextInput(flags, "take-file", "take").trim();
    if (!coordinatorTake) {
      console.error(
        "Error: --take-file (or --take) with Coordinator's blind Round 1 findings is required."
      );
      process.exit(1);
    }

    const cwd =
      typeof flags.cwd === "string" ? resolve(expandHome(flags.cwd)) : process.cwd();
    const maxRounds = Math.max(2, Math.min(6, Number(flags["max-rounds"] || 3)));
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const sessionId = `${ts}-${slugify(topic).slice(0, 24)}`;
    const sessionDir = join(SESSIONS_DIR, sessionId);
    mkdirSync(sessionDir, { recursive: true });

    const transcriptMdPath = join(DEBATES_DIR, `${sessionId}.md`);
    const transcriptHtmlPath = join(DEBATES_DIR, `${sessionId}.html`);

    const participants: AgentId[] = ALL_AGENTS;
    writeFileSync(
      join(sessionDir, "init.json"),
      JSON.stringify(
        {
          sessionId,
          topic,
          cwd,
          mode: "coordinated",
          coordinator,
          participants,
          maxRounds,
          transcriptMdPath,
          transcriptHtmlPath,
        },
        null,
        2
      ),
      "utf-8"
    );

    const srv = await spawnDetachedServer(sessionDir);
    if (!flags["no-open"]) {
      openBrowser(srv.url);
    }
    console.error(`[Council] Live Browser Debate Room: ${srv.url}`);
    console.error(
      `[Council] Running Round 1 blind research across peers (${participants
        .filter((a) => a !== coordinator)
        .map((a) => AGENTS[a].name)
        .join(" & ")})...`
    );

    const res = await fetch(`${srv.url}/api/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ coordinatorTake }),
      signal: AbortSignal.timeout(600_000),
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (sub === "round") {
    const sessionId = String(flags.session || "").trim();
    if (!sessionId) {
      console.error("Error: --session <id> is required.");
      process.exit(1);
    }
    const coordinatorTake = readTextInput(flags, "take-file", "take").trim();
    if (!coordinatorTake) {
      console.error(
        "Error: --take-file (or --take) with Coordinator's round rebuttal is required."
      );
      process.exit(1);
    }
    const srv = getServerInfo(sessionId);
    console.error(`[Council] Running next cross-examination round in ${srv.url} ...`);
    const res = await fetch(`${srv.url}/api/round`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ coordinatorTake }),
      signal: AbortSignal.timeout(600_000),
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (sub === "finish") {
    const sessionId = String(flags.session || "").trim();
    if (!sessionId) {
      console.error("Error: --session <id> is required.");
      process.exit(1);
    }
    const summary = readTextInput(flags, "summary-file", "summary").trim();
    if (!summary) {
      console.error("Error: --summary-file (or --summary) is required.");
      process.exit(1);
    }
    const consensusFlag =
      typeof flags.consensus === "string"
        ? flags.consensus.toLowerCase() === "true"
        : undefined;
    const srv = getServerInfo(sessionId);
    const res = await fetch(`${srv.url}/api/finish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary, consensusReached: consensusFlag }),
    });
    const data = (await res.json()) as any;
    if (typeof flags["save-to"] === "string" && flags["save-to"].trim()) {
      const targetPath = resolve(expandHome(flags["save-to"].trim()));
      mkdirSync(join(targetPath, ".."), { recursive: true });
      writeFileSync(targetPath, summary + "\n", "utf-8");
      data.savedNotePath = targetPath;
    }
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (sub === "ask") {
    const topic = String(flags.topic || positional.slice(1).join(" ") || "").trim();
    if (!topic) {
      console.error('Usage: council ask "<question>"');
      process.exit(1);
    }
    const lead = validateAgent(flags.lead, "claude");
    const cwd =
      typeof flags.cwd === "string" ? resolve(expandHome(flags.cwd)) : process.cwd();
    const maxRounds = Math.max(2, Math.min(6, Number(flags["max-rounds"] || 3)));
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const sessionId = `${ts}-${slugify(topic).slice(0, 24)}`;
    const sessionDir = join(SESSIONS_DIR, sessionId);
    mkdirSync(sessionDir, { recursive: true });

    const transcriptMdPath = join(DEBATES_DIR, `${sessionId}.md`);
    const transcriptHtmlPath = join(DEBATES_DIR, `${sessionId}.html`);

    writeFileSync(
      join(sessionDir, "init.json"),
      JSON.stringify(
        {
          sessionId,
          topic,
          cwd,
          mode: "standalone",
          coordinator: lead,
          participants: ALL_AGENTS,
          maxRounds,
          transcriptMdPath,
          transcriptHtmlPath,
        },
        null,
        2
      ),
      "utf-8"
    );

    const srv = await spawnDetachedServer(sessionDir);
    if (!flags["no-open"]) {
      openBrowser(srv.url);
    }
    console.error(`[Council] Live Browser Debate Room: ${srv.url}`);
    console.error(
      `[Council] All 3 agents (Antigravity, Claude Code, Codex) debating up to ${maxRounds} rounds...`
    );

    const res = await fetch(`${srv.url}/api/auto`, {
      method: "POST",
      signal: AbortSignal.timeout(1_200_000),
    });
    const data = (await res.json()) as any;
    if (typeof flags["save-to"] === "string" && flags["save-to"].trim() && data.finalSummary) {
      const targetPath = resolve(expandHome(flags["save-to"].trim()));
      mkdirSync(join(targetPath, ".."), { recursive: true });
      writeFileSync(targetPath, String(data.finalSummary).trim() + "\n", "utf-8");
      data.savedNotePath = targetPath;
    }
    if (flags.json) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      console.log(
        `\n=== FINAL COUNCIL VERDICT (${
          data.consensusReached
            ? "Consensus Reached"
            : "Synthesized after " + data.roundsRun + " rounds"
        }) ===\n`
      );
      console.log(data.finalSummary);
      console.log(`\nLive Room: ${data.url}`);
      console.log(`Markdown : ${data.transcriptMdPath}`);
      console.log(`HTML     : ${data.transcriptHtmlPath}`);
    }
    return;
  }

  if (sub === "status") {
    const sessionId = String(flags.session || "").trim();
    const srv = getServerInfo(sessionId);
    const res = await fetch(`${srv.url}/api/state`);
    console.log(JSON.stringify(await res.json(), null, 2));
    return;
  }

  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error("Council error:", err?.message || err);
  process.exit(1);
});
