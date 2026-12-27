import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { buildSeatRoster } from "./types";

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
  throw new Error("Timed out waiting for Council Live Browser Debate Room server to start.");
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

function printHelp() {
  console.log(`Council Internal Orchestrator (invoked by the active Coordinator agent via the council skill)

Commands:
  open         --coordinator <spec> [--seats <spec1,spec2,...>] --topic "<question>" [--cwd <dir>] [--max-rounds 3] [--serve] [--no-open]
  begin-round  --session <id> --take-file <file> [--wait]
  post-turn    --session <id> --seat <seatId> --take-file <file> [--wait]
  await-round  --session <id>
  finish       --session <id> --summary-file <file> [--save-to <repo-doc.md>] [--consensus true|false]
  status       --session <id>

Seat spec examples (--seats):
  Cross-provider (default): agy,claude,codex
  Claude models           : claude:fable,claude:opus,claude:sonnet
  Codex models            : codex:astra,codex:sol
  Antigravity models      : agy:carbon,agy:neon,agy:hydrogen
  Mixed N-seat panel      : claude:fable,claude:opus,codex:astra,codex:sol,agy:carbon,agy:neon
`);
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const sub = positional[0];

  if (!sub || sub === "help" || flags.help) {
    printHelp();
    return;
  }

  mkdirSync(SESSIONS_DIR, { recursive: true });
  mkdirSync(DEBATES_DIR, { recursive: true });

  if (sub === "open") {
    const coordinatorSpec = String(flags.coordinator || "agy").trim();
    const topic = String(flags.topic || positional.slice(1).join(" ") || "").trim();
    if (!topic) {
      console.error("Error: --topic is required for `open`.");
      process.exit(1);
    }

    const rawSeatsStr =
      typeof flags.seats === "string" && flags.seats.trim()
        ? flags.seats.trim()
        : "agy,claude,codex";
    const seatSpecs = rawSeatsStr
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const { coordinatorSeatId, seats } = buildSeatRoster(coordinatorSpec, seatSpecs);
    const cwd =
      typeof flags.cwd === "string" ? resolve(expandHome(flags.cwd)) : process.cwd();
    const maxRounds = Math.max(2, Math.min(8, Number(flags["max-rounds"] || 3)));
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
          coordinatorSeatId,
          seats,
          maxRounds,
          transcriptMdPath,
          transcriptHtmlPath,
        },
        null,
        2
      ),
      "utf-8"
    );

    if (flags.serve) {
      // Foreground daemon mode: safe inside Windows/Unix agent tool harnesses that terminate child Job Objects when non-daemon commands exit
      const serverScript = join(SCRIPTS_DIR, "server.ts");
      const bunBin = process.execPath || "bun";
      const serverJsonPath = join(sessionDir, "server.json");
      const proc = Bun.spawn([bunBin, serverScript, "--session-dir", sessionDir], {
        stdout: "inherit",
        stderr: "inherit",
        stdin: "ignore",
      });

      const deadline = Date.now() + 8000;
      let srvInfo: any = null;
      while (Date.now() < deadline) {
        if (existsSync(serverJsonPath)) {
          try {
            const parsed = JSON.parse(readFileSync(serverJsonPath, "utf-8"));
            if (parsed?.url) {
              srvInfo = parsed;
              break;
            }
          } catch {}
        }
        await Bun.sleep(100);
      }
      if (!srvInfo) {
        try { proc.kill(); } catch {}
        throw new Error("Timed out waiting for Council Live Debate Room server to bind.");
      }
      if (!flags["no-open"]) {
        openBrowser(srvInfo.url);
      }
      console.log(
        JSON.stringify(
          {
            ok: true,
            sessionId,
            url: srvInfo.url,
            maxRounds,
            coordinatorSeat: seats.find((s) => s.seatId === coordinatorSeatId),
            nativeSeats: seats.filter((s) => s.kind === "native"),
            cliSeats: seats.filter((s) => s.kind === "cli"),
            allSeats: seats,
          },
          null,
          2
        )
      );
      await proc.exited;
      return;
    }

    const srv = await spawnDetachedServer(sessionDir);
    if (!flags["no-open"]) {
      openBrowser(srv.url);
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          sessionId,
          url: srv.url,
          maxRounds,
          coordinatorSeat: seats.find((s) => s.seatId === coordinatorSeatId),
          nativeSeats: seats.filter((s) => s.kind === "native"),
          cliSeats: seats.filter((s) => s.kind === "cli"),
          allSeats: seats,
        },
        null,
        2
      )
    );
    return;
  }

  if (sub === "begin-round") {
    const sessionId = String(flags.session || "").trim();
    if (!sessionId) {
      console.error("Error: --session <id> is required.");
      process.exit(1);
    }
    const coordinatorTake = readTextInput(flags, "take-file", "take").trim();
    if (!coordinatorTake) {
      console.error("Error: --take-file (or --take) is required for `begin-round`.");
      process.exit(1);
    }
    const srv = getServerInfo(sessionId);
    const res = await fetch(`${srv.url}/api/begin-round`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ coordinatorTake, wait: Boolean(flags.wait) }),
      signal: AbortSignal.timeout(600_000),
    });
    console.log(JSON.stringify(await res.json(), null, 2));
    return;
  }

  if (sub === "post-turn") {
    const sessionId = String(flags.session || "").trim();
    const seatId = String(flags.seat || "").trim();
    if (!sessionId || !seatId) {
      console.error("Error: --session <id> and --seat <seatId> are required.");
      process.exit(1);
    }
    const take = readTextInput(flags, "take-file", "take").trim();
    if (!take) {
      console.error("Error: --take-file (or --take) is required for `post-turn`.");
      process.exit(1);
    }
    const srv = getServerInfo(sessionId);
    const res = await fetch(`${srv.url}/api/post-turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seatId, take, wait: Boolean(flags.wait) }),
      signal: AbortSignal.timeout(600_000),
    });
    console.log(JSON.stringify(await res.json(), null, 2));
    return;
  }

  if (sub === "await-round") {
    const sessionId = String(flags.session || "").trim();
    if (!sessionId) {
      console.error("Error: --session <id> is required.");
      process.exit(1);
    }
    const srv = getServerInfo(sessionId);
    const res = await fetch(`${srv.url}/api/await-round`, {
      method: "POST",
      signal: AbortSignal.timeout(600_000),
    });
    console.log(JSON.stringify(await res.json(), null, 2));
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
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, summary + "\n", "utf-8");
      data.savedNotePath = targetPath;
    }
    console.log(JSON.stringify(data, null, 2));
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
