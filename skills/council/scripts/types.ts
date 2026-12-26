import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type ProviderId = "agy" | "claude" | "codex";

export type SeatKind = "coordinator" | "native" | "cli";

export type Stance = "PROPOSE" | "CHALLENGE" | "AGREE" | "SYNTHESIS";

export interface SeatConfig {
  seatId: string;
  spec: string;
  provider: ProviderId;
  /** Resolved model argument for CLI / native subagent tool, or undefined for provider default */
  model?: string;
  /** Short model alias if supplied (e.g. "fable", "astra", "neon") */
  modelAlias?: string;
  label: string;
  accent: string;
  kind: SeatKind;
}

export interface SeatLiveStatus {
  seatId: string;
  kind: SeatKind;
  state: "idle" | "thinking" | "tool" | "streaming" | "done" | "error";
  activity: string;
  stance?: Stance;
  position?: string;
  remoteSessionId?: string;
  updatedAt: number;
}

export interface DebateTurn {
  id: string;
  round: number;
  speaker: string; // seatId or "human"
  speakerName: string;
  role: SeatKind | "human";
  text: string;
  cleanText: string;
  stance?: Stance;
  position?: string;
  tools: string[];
  streaming: boolean;
  startedAt: number;
  completedAt?: number;
  durationMs?: number;
  error?: string;
}

export interface HumanInterjection {
  id: string;
  text: string;
  createdAt: number;
  deliveredInRound?: number;
}

export interface DebateSessionState {
  sessionId: string;
  topic: string;
  cwd: string;
  coordinatorSeatId: string;
  seats: SeatConfig[];
  currentRound: number;
  maxRounds: number;
  phase: "starting" | "debating" | "awaiting_coordinator" | "consensus" | "finished" | "error";
  consensusReached: boolean;
  statuses: Record<string, SeatLiveStatus>;
  turns: DebateTurn[];
  interjections: HumanInterjection[];
  finalSummary?: string;
  port: number;
  url: string;
  transcriptMdPath: string;
  transcriptHtmlPath: string;
  createdAt: number;
  updatedAt: number;
}

const PROVIDER_PALETTES: Record<ProviderId, string[]> = {
  agy: ["#22d3ee", "#38bdf8", "#2dd4bf", "#818cf8"],
  claude: ["#f59e0b", "#fb7185", "#f97316", "#eab308"],
  codex: ["#a78bfa", "#34d399", "#e879f9", "#60a5fa"],
};

const PROVIDER_NAMES: Record<ProviderId, string> = {
  agy: "Antigravity",
  claude: "Claude Code",
  codex: "Codex",
};

function readCodexModelSlugs(): string[] {
  try {
    const p = join(homedir(), ".codex", "models_cache.json");
    if (!existsSync(p)) return [];
    const data = JSON.parse(readFileSync(p, "utf-8"));
    if (Array.isArray(data?.models)) {
      return data.models.map((m: any) => String(m?.slug || "")).filter(Boolean);
    }
  } catch {}
  return [];
}

export function normalizeProvider(raw: string): ProviderId {
  const s = raw.toLowerCase().trim();
  if (s === "agy" || s === "antigravity" || s === "gemini") return "agy";
  if (s === "claude" || s === "claude-code" || s === "anthropic") return "claude";
  if (s === "codex" || s === "openai") return "codex";
  throw new Error(`Unknown provider "${raw}". Supported providers: agy, claude, codex.`);
}

export function resolveModelForProvider(
  provider: ProviderId,
  rawModel?: string
): { model?: string; modelAlias?: string; displaySuffix?: string } {
  const m = (rawModel || "").trim();
  if (!m || m.toLowerCase() === "default" || m.toLowerCase() === "inherit") {
    return {};
  }
  const lower = m.toLowerCase();

  if (provider === "claude") {
    const known: Record<string, string> = {
      fable: "Fable",
      opus: "Opus",
      sonnet: "Sonnet",
      haiku: "Haiku",
    };
    if (known[lower]) {
      return { model: lower, modelAlias: lower, displaySuffix: known[lower] };
    }
    return { model: m, modelAlias: lower, displaySuffix: m };
  }

  if (provider === "codex") {
    const slugs = readCodexModelSlugs();
    const families: Record<string, { fallback: string; title: string }> = {
      astra: { fallback: "gpt-6.3-astra", title: "Astra" },
      sol: { fallback: "gpt-6.2-sol", title: "Sol" },
      terra: { fallback: "gpt-6.1-terra", title: "Terra" },
      luna: { fallback: "gpt-6-luna", title: "Luna" },
    };
    if (families[lower]) {
      const match = slugs.find((slug) => slug.toLowerCase().endsWith(`-${lower}`));
      return {
        model: match || families[lower].fallback,
        modelAlias: lower,
        displaySuffix: families[lower].title,
      };
    }
    return { model: m, modelAlias: lower, displaySuffix: m };
  }

  if (provider === "agy") {
    // Support e.g. "carbon", "neon", "neon-xhigh", "hydrogen-medium", "helium", or full "Gemini Neon (High)"
    const agyMatch = lower.match(/^(carbon|neon|hydrogen|helium)(?:-(low|medium|high|xhigh))?$/);
    if (agyMatch) {
      const fam = agyMatch[1];
      const effRaw = agyMatch[2] || "high";
      const famTitle = fam.charAt(0).toUpperCase() + fam.slice(1);
      const effTitle =
        effRaw === "xhigh"
          ? "XHigh"
          : effRaw.charAt(0).toUpperCase() + effRaw.slice(1);
      const full = `Gemini ${famTitle} (${effTitle})`;
      return {
        model: full,
        modelAlias: fam,
        displaySuffix: effRaw === "high" ? famTitle : `${famTitle} ${effTitle}`,
      };
    }
    return { model: m, modelAlias: lower, displaySuffix: m };
  }

  return { model: m, modelAlias: lower, displaySuffix: m };
}

/**
 * Parses a seat specification of the form:
 *   `<provider>[:<model>][#<customTag>][@native|@cli]`
 * Examples:
 *   `agy`, `claude:fable`, `claude:opus#skeptic`, `codex:astra`, `agy:neon@cli`
 */
export function parseSeatSpec(rawSpec: string): {
  provider: ProviderId;
  rawModel?: string;
  tag?: string;
  forcedMode?: "native" | "cli";
} {
  let s = rawSpec.trim();
  let forcedMode: "native" | "cli" | undefined;
  if (s.endsWith("@native")) {
    forcedMode = "native";
    s = s.slice(0, -7);
  } else if (s.endsWith("@cli")) {
    forcedMode = "cli";
    s = s.slice(0, -4);
  }

  let tag: string | undefined;
  const hashIdx = s.indexOf("#");
  if (hashIdx !== -1) {
    tag = s.slice(hashIdx + 1).trim() || undefined;
    s = s.slice(0, hashIdx);
  }

  const colonIdx = s.indexOf(":");
  if (colonIdx === -1) {
    // Also allow bare well-known model names without provider prefix!
    const bare = s.toLowerCase().trim();
    if (["fable", "opus", "sonnet", "haiku"].includes(bare)) {
      return { provider: "claude", rawModel: bare, tag, forcedMode };
    }
    if (["astra", "sol", "terra", "luna"].includes(bare)) {
      return { provider: "codex", rawModel: bare, tag, forcedMode };
    }
    if (["carbon", "neon", "hydrogen", "helium"].includes(bare)) {
      return { provider: "agy", rawModel: bare, tag, forcedMode };
    }
    return { provider: normalizeProvider(s), tag, forcedMode };
  }

  const provider = normalizeProvider(s.slice(0, colonIdx));
  const rawModel = s.slice(colonIdx + 1).trim() || undefined;
  return { provider, rawModel, tag, forcedMode };
}

export function buildSeatRoster(
  coordinatorSpecRaw: string,
  seatSpecsRaw: string[]
): { coordinatorSeatId: string; seats: SeatConfig[] } {
  const coordParsed = parseSeatSpec(coordinatorSpecRaw);
  const coordResolved = resolveModelForProvider(coordParsed.provider, coordParsed.rawModel);

  const parsedList = seatSpecsRaw.map((sp) => ({
    raw: sp.trim(),
    parsed: parseSeatSpec(sp),
  }));

  // Check if coordinator already matches one entry in seatSpecsRaw; if not, prepend coordinator
  let coordIndex = parsedList.findIndex((item) => {
    if (item.parsed.provider !== coordParsed.provider) return false;
    const itemRes = resolveModelForProvider(item.parsed.provider, item.parsed.rawModel);
    if ((coordParsed.tag || "") !== (item.parsed.tag || "")) return false;
    if (coordResolved.model && itemRes.model) return coordResolved.model === itemRes.model;
    if (!coordResolved.model && !itemRes.model) return true;
    return false;
  });

  if (coordIndex === -1) {
    // If coordinator was passed as bare provider (e.g. `claude`) and seats has `claude:opus`,
    // only prepend if no bare provider match; otherwise prepend coordinator cleanly
    parsedList.unshift({ raw: coordinatorSpecRaw.trim(), parsed: coordParsed });
    coordIndex = 0;
  }

  const providerColorCounts: Record<ProviderId, number> = { agy: 0, claude: 0, codex: 0 };
  const usedIds = new Set<string>();
  const seats: SeatConfig[] = [];
  let coordinatorSeatId = "";

  parsedList.forEach((item, idx) => {
    const { provider, rawModel, tag, forcedMode } = item.parsed;
    const resolved = resolveModelForProvider(provider, rawModel);
    const isCoord = idx === coordIndex;

    const baseSlugParts: string[] = [provider];
    if (resolved.modelAlias) {
      baseSlugParts.push(resolved.modelAlias.replace(/[^a-z0-9]+/gi, "-").toLowerCase());
    }
    if (tag) {
      baseSlugParts.push(tag.replace(/[^a-z0-9]+/gi, "-").toLowerCase());
    }
    let seatId = baseSlugParts.join("-");
    let suffix = 2;
    while (usedIds.has(seatId)) {
      seatId = `${baseSlugParts.join("-")}-${suffix++}`;
    }
    usedIds.add(seatId);

    const pName = PROVIDER_NAMES[provider];
    const parts: string[] = [];
    if (resolved.displaySuffix) parts.push(resolved.displaySuffix);
    if (tag) parts.push(`#${tag}`);
    const label = parts.length > 0 ? `${pName} (${parts.join(" ")})` : pName;

    const palette = PROVIDER_PALETTES[provider];
    const accent = palette[providerColorCounts[provider] % palette.length];
    providerColorCounts[provider]++;

    let kind: SeatKind;
    if (isCoord) {
      kind = "coordinator";
      coordinatorSeatId = seatId;
    } else if (forcedMode) {
      kind = forcedMode;
    } else if (provider === coordParsed.provider) {
      kind = "native";
    } else {
      kind = "cli";
    }

    seats.push({
      seatId,
      spec: item.raw,
      provider,
      model: resolved.model,
      modelAlias: resolved.modelAlias,
      label,
      accent,
      kind,
    });
  });

  if (seats.length < 2) {
    throw new Error("A council debate requires at least 2 seats.");
  }

  return { coordinatorSeatId, seats };
}
