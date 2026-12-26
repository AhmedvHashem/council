export type AgentId = "agy" | "claude" | "codex";

export type Stance = "PROPOSE" | "CHALLENGE" | "AGREE" | "SYNTHESIS";

export interface AgentMeta {
  id: AgentId;
  name: string;
  accent: string;
  badge: string;
}

export const AGENTS: Record<AgentId, AgentMeta> = {
  agy: {
    id: "agy",
    name: "Antigravity",
    accent: "#22d3ee",
    badge: "Gemini / AGY",
  },
  claude: {
    id: "claude",
    name: "Claude Code",
    accent: "#f59e0b",
    badge: "Claude",
  },
  codex: {
    id: "codex",
    name: "Codex",
    accent: "#a78bfa",
    badge: "OpenAI Codex",
  },
};

export const ALL_AGENTS: AgentId[] = ["agy", "claude", "codex"];

export interface AgentLiveStatus {
  agent: AgentId;
  role: "coordinator" | "peer";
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
  speaker: AgentId | "human";
  speakerName: string;
  role: "coordinator" | "peer" | "human";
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
  mode: "coordinated" | "standalone";
  coordinator: AgentId;
  participants: AgentId[];
  currentRound: number;
  maxRounds: number;
  phase: "starting" | "debating" | "awaiting_coordinator" | "consensus" | "finished" | "error";
  consensusReached: boolean;
  statuses: Record<AgentId, AgentLiveStatus>;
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
