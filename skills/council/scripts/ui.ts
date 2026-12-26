import type { DebateSessionState } from "./types";

export function renderDebateHtml(initialState?: DebateSessionState, standalone = false): string {
  const bootstrapJson = initialState
    ? JSON.stringify(initialState).replace(/</g, "\\u003c")
    : "null";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Agents Council — Live Debate Room</title>
<style>
  :root {
    --bg: #0b0e14;
    --panel: #131822;
    --panel-2: #19202e;
    --border: #263044;
    --text: #e6edf7;
    --muted: #8b9bb4;
    --agy: #22d3ee;
    --claude: #f59e0b;
    --codex: #a78bfa;
    --human: #34d399;
    --agree: #10b981;
    --challenge: #f43f5e;
    --propose: #38bdf8;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    background: radial-gradient(circle at 15% 0%, #141c2e 0%, var(--bg) 55%);
    color: var(--text);
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 30;
    backdrop-filter: blur(14px);
    background: rgba(11, 14, 20, 0.88);
    border-bottom: 1px solid var(--border);
    padding: 14px 24px;
  }
  .header-top {
    max-width: 1320px;
    margin: 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--muted);
    font-weight: 700;
  }
  .live-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--agree);
    box-shadow: 0 0 10px var(--agree);
    animation: pulse 1.6s infinite;
  }
  .live-dot.done {
    background: var(--agy);
    box-shadow: none;
    animation: none;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.85); }
  }
  .topic-title {
    max-width: 1320px;
    margin: 8px auto 0;
    font-size: 18px;
    font-weight: 650;
    line-height: 1.35;
    color: #f8fafc;
  }
  .header-badges {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .pill {
    font-size: 12px;
    padding: 5px 11px;
    border-radius: 999px;
    background: var(--panel-2);
    border: 1px solid var(--border);
    color: var(--text);
    font-weight: 600;
  }
  .pill.phase-consensus, .pill.phase-finished {
    border-color: rgba(16, 185, 129, 0.5);
    background: rgba(16, 185, 129, 0.14);
    color: #6ee7b7;
  }
  .btn-small {
    cursor: pointer;
    font-size: 12px;
    padding: 5px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    font-weight: 600;
    transition: background 0.15s, border-color 0.15s;
  }
  .btn-small:hover {
    background: #232d42;
    border-color: #3b4a68;
  }
  main {
    max-width: 1320px;
    width: 100%;
    margin: 0 auto;
    padding: 18px 24px 110px;
    flex: 1;
  }
  .roster {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
    margin-bottom: 22px;
  }
  @media (max-width: 900px) {
    .roster { grid-template-columns: 1fr; }
  }
  .agent-card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 13px 15px;
    position: relative;
    overflow: hidden;
  }
  .agent-card::before {
    content: "";
    position: absolute;
    top: 0; left: 0; right: 0;
    height: 3px;
    background: var(--accent, var(--agy));
  }
  .agent-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 7px;
  }
  .agent-name {
    font-weight: 700;
    font-size: 14px;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .role-tag {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(255,255,255,0.07);
    color: var(--muted);
  }
  .role-tag.coordinator {
    background: rgba(34, 211, 238, 0.14);
    color: #67e8f9;
  }
  .stance-badge {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 6px;
    letter-spacing: 0.04em;
  }
  .stance-AGREE { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.4); }
  .stance-CHALLENGE { background: rgba(244, 63, 94, 0.18); color: #fda4af; border: 1px solid rgba(244,63,94,0.4); }
  .stance-PROPOSE { background: rgba(56, 189, 248, 0.16); color: #7dd3fc; border: 1px solid rgba(56,189,248,0.35); }
  .stance-SYNTHESIS { background: rgba(167, 139, 250, 0.2); color: #ddd6fe; border: 1px solid rgba(167,139,250,0.4); }
  .agent-activity {
    font-size: 12px;
    color: var(--muted);
    display: flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .spinner {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent, var(--agy));
    flex-shrink: 0;
    animation: pulse 1s infinite;
  }
  .agent-pos {
    margin-top: 7px;
    font-size: 12px;
    color: #cbd5e1;
    background: rgba(255,255,255,0.03);
    border-radius: 7px;
    padding: 6px 8px;
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .verdict-box {
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(34, 211, 238, 0.08));
    border: 1px solid rgba(16, 185, 129, 0.45);
    border-radius: 14px;
    padding: 18px 22px;
    margin-bottom: 26px;
  }
  .verdict-title {
    font-size: 13px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #6ee7b7;
    margin-bottom: 10px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .round-section {
    margin-bottom: 28px;
  }
  .round-header {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 14px;
  }
  .round-title {
    font-size: 13px;
    font-weight: 750;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
  }
  .round-line {
    flex: 1;
    height: 1px;
    background: var(--border);
  }
  .round-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
    gap: 14px;
    align-items: start;
  }
  .turn-card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 15px 17px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .turn-card.human-card {
    grid-column: 1 / -1;
    background: rgba(52, 211, 153, 0.08);
    border-color: rgba(52, 211, 153, 0.38);
  }
  .turn-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid rgba(255,255,255,0.06);
    padding-bottom: 9px;
  }
  .turn-speaker {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 700;
    font-size: 14px;
  }
  .speaker-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent, var(--agy));
  }
  .turn-meta {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 11px;
    color: var(--muted);
  }
  .pos-banner {
    font-size: 12.5px;
    padding: 7px 10px;
    border-radius: 8px;
    background: rgba(255,255,255,0.04);
    border-left: 3px solid var(--accent, var(--agy));
    color: #f1f5f9;
    font-weight: 550;
  }
  .md-body {
    font-size: 13.5px;
    line-height: 1.58;
    color: #dbe4f0;
    overflow-wrap: anywhere;
  }
  .md-body h1, .md-body h2, .md-body h3, .md-body h4 {
    margin: 12px 0 6px;
    color: #f8fafc;
    line-height: 1.3;
  }
  .md-body h1 { font-size: 17px; }
  .md-body h2 { font-size: 15.5px; }
  .md-body h3 { font-size: 14px; }
  .md-body p { margin: 0 0 9px; }
  .md-body ul, .md-body ol { margin: 4px 0 10px; padding-left: 20px; }
  .md-body li { margin-bottom: 4px; }
  .md-body code {
    font-family: "Cascadia Code", Consolas, monospace;
    font-size: 12px;
    background: rgba(255,255,255,0.08);
    padding: 1px 5px;
    border-radius: 4px;
    color: #f8fafc;
  }
  .md-body pre {
    background: #090c12;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    overflow-x: auto;
    margin: 8px 0;
  }
  .md-body pre code {
    background: none;
    padding: 0;
    font-size: 12px;
  }
  .md-body blockquote {
    margin: 6px 0;
    padding: 4px 10px;
    border-left: 3px solid #475569;
    color: var(--muted);
  }
  .tools-details {
    font-size: 11.5px;
    color: var(--muted);
    border-top: 1px solid rgba(255,255,255,0.05);
    padding-top: 7px;
  }
  .tools-details summary {
    cursor: pointer;
    user-select: none;
  }
  .tools-list {
    margin: 6px 0 0;
    padding-left: 16px;
    font-family: "Cascadia Code", Consolas, monospace;
    font-size: 11px;
  }
  .typing-cursor::after {
    content: "▋";
    color: var(--agy);
    margin-left: 2px;
    animation: pulse 0.9s infinite;
  }
  .interject-bar {
    position: fixed;
    bottom: 0; left: 0; right: 0;
    background: rgba(13, 17, 25, 0.94);
    backdrop-filter: blur(12px);
    border-top: 1px solid var(--border);
    padding: 12px 24px;
    z-index: 40;
  }
  .interject-inner {
    max-width: 1320px;
    margin: 0 auto;
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .interject-input {
    flex: 1;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 14px;
    color: var(--text);
    font-size: 13.5px;
    outline: none;
  }
  .interject-input:focus {
    border-color: var(--agy);
  }
  .interject-btn {
    cursor: pointer;
    background: var(--agy);
    color: #062028;
    font-weight: 700;
    border: none;
    border-radius: 10px;
    padding: 10px 18px;
    font-size: 13px;
  }
  .interject-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
</head>
<body>
<header>
  <div class="header-top">
    <div class="brand">
      <span id="liveDot" class="live-dot"></span>
      <span>Agents Council · Real-Time Debate Room</span>
      <span id="elapsedLabel" style="color:#64748b;"></span>
    </div>
    <div class="header-badges">
      <span id="roundPill" class="pill">Initializing...</span>
      <span id="phasePill" class="pill">Starting</span>
      <button id="copyMdBtn" class="btn-small" title="Copy full Markdown transcript">Copy Markdown</button>
    </div>
  </div>
  <div id="topicTitle" class="topic-title">Loading debate session...</div>
</header>

<main>
  <section id="rosterSection" class="roster"></section>
  <section id="verdictContainer"></section>
  <section id="timelineSection"></section>
</main>

${
  standalone
    ? ""
    : `<div class="interject-bar" id="interjectBar">
  <form id="interjectForm" class="interject-inner">
    <input
      id="interjectInput"
      class="interject-input"
      type="text"
      placeholder="Optional live steer: drop a constraint or question for the next round (doesn't pause current speakers)..."
      autocomplete="off"
    />
    <button id="interjectBtn" class="interject-btn" type="submit">Send to Next Round</button>
  </form>
</div>`
}

<script>
const STANDALONE = ${standalone ? "true" : "false"};
let STATE = ${bootstrapJson};
const OPEN_DETAILS = new Set();
const ACCENTS = { agy: "#22d3ee", claude: "#f59e0b", codex: "#a78bfa", human: "#34d399" };
const NAMES = { agy: "Antigravity", claude: "Claude Code", codex: "Codex", human: "You (Live Steer)" };

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdown(src) {
  if (!src) return "";
  const codeBlocks = [];
  let text = String(src).replace(/\`\`\`([a-zA-Z0-9_-]*)\n([\s\S]*?)\`\`\`/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push('<pre><code>' + escapeHtml(code.replace(/\n$/, "")) + '</code></pre>');
    return "@@CODEBLOCK_" + idx + "@@";
  });

  const lines = text.split(/\r?\n/);
  const out = [];
  let inList = false;

  const inlineFmt = (str) => {
    let s = escapeHtml(str);
    s = s.replace(/\`([^\`]+)\`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    return s;
  };

  for (const rawLine of lines) {
    const line = rawLine;
    if (/^@@CODEBLOCK_\d+@@$/.test(line.trim())) {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push(line.trim());
      continue;
    }
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      if (inList) { out.push("</ul>"); inList = false; }
      const lvl = hMatch[1].length;
      out.push("<h" + lvl + ">" + inlineFmt(hMatch[2]) + "</h" + lvl + ">");
      continue;
    }
    const liMatch = line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);
    if (liMatch) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push("<li>" + inlineFmt(liMatch[1]) + "</li>");
      continue;
    }
    if (inList && line.trim() === "") {
      out.push("</ul>");
      inList = false;
      continue;
    }
    if (line.trim().startsWith(">")) {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push("<blockquote>" + inlineFmt(line.replace(/^\s*>\s?/, "")) + "</blockquote>");
      continue;
    }
    if (line.trim() === "---") {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push('<hr style="border:none;border-top:1px solid #263044;margin:10px 0;" />');
      continue;
    }
    if (line.trim() !== "") {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push("<p>" + inlineFmt(line) + "</p>");
    }
  }
  if (inList) out.push("</ul>");

  let html = out.join("\n");
  codeBlocks.forEach((cb, idx) => {
    html = html.replace("@@CODEBLOCK_" + idx + "@@", cb);
  });
  return html;
}

function formatDuration(ms) {
  if (!ms && ms !== 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return s + "s";
  return Math.floor(s / 60) + "m " + (s % 60) + "s";
}

function renderAll() {
  if (!STATE) return;
  document.getElementById("topicTitle").textContent = STATE.topic;
  document.getElementById("roundPill").textContent =
    "Round " + Math.max(1, STATE.currentRound) + " / " + STATE.maxRounds;

  const phaseMap = {
    starting: "Starting",
    debating: "Live Debate",
    awaiting_coordinator: "Coordinator Reviewing",
    consensus: "Consensus Reached ✓",
    finished: STATE.consensusReached ? "Finished · Consensus ✓" : "Finished · Synthesized",
    error: "Error",
  };
  const phasePill = document.getElementById("phasePill");
  phasePill.textContent = phaseMap[STATE.phase] || STATE.phase;
  phasePill.className = "pill phase-" + STATE.phase;

  const liveDot = document.getElementById("liveDot");
  if (STATE.phase === "finished" || STATE.phase === "error") {
    liveDot.classList.add("done");
  } else {
    liveDot.classList.remove("done");
  }

  // Roster
  const rosterEl = document.getElementById("rosterSection");
  rosterEl.innerHTML = STATE.participants.map((id) => {
    const st = STATE.statuses[id] || { state: "idle", activity: "Waiting...", role: "peer" };
    const busy = st.state === "thinking" || st.state === "tool" || st.state === "streaming";
    const stanceHtml = st.stance
      ? '<span class="stance-badge stance-' + escapeHtml(st.stance) + '">' + escapeHtml(st.stance) + "</span>"
      : "";
    const posHtml = st.position
      ? '<div class="agent-pos" title="' + escapeHtml(st.position) + '"><strong>Position:</strong> ' + escapeHtml(st.position) + "</div>"
      : "";
    return (
      '<div class="agent-card" style="--accent:' + ACCENTS[id] + '">' +
        '<div class="agent-head">' +
          '<div class="agent-name">' +
            '<span>' + escapeHtml(NAMES[id]) + '</span>' +
            '<span class="role-tag ' + st.role + '">' + escapeHtml(st.role) + '</span>' +
          '</div>' +
          stanceHtml +
        '</div>' +
        '<div class="agent-activity">' +
          (busy ? '<span class="spinner"></span>' : '') +
          '<span title="' + escapeHtml(st.activity) + '">' + escapeHtml(st.activity || "Ready") + '</span>' +
        '</div>' +
        posHtml +
      '</div>'
    );
  }).join("");

  // Final verdict
  const verdictEl = document.getElementById("verdictContainer");
  if (STATE.finalSummary) {
    verdictEl.innerHTML =
      '<div class="verdict-box">' +
        '<div class="verdict-title"><span>✓ Final Council Verdict (Synthesized by ' + escapeHtml(NAMES[STATE.coordinator]) + ')</span></div>' +
        '<div class="md-body">' + renderMarkdown(STATE.finalSummary) + '</div>' +
      '</div>';
  } else {
    verdictEl.innerHTML = "";
  }

  // Group turns by round
  const roundsMap = new Map();
  for (const t of STATE.turns) {
    if (!roundsMap.has(t.round)) roundsMap.set(t.round, []);
    roundsMap.get(t.round).push(t);
  }

  const roundNums = Array.from(roundsMap.keys()).sort((a, b) => a - b);
  const timelineEl = document.getElementById("timelineSection");
  timelineEl.innerHTML = roundNums.map((rNum) => {
    const rTitle =
      rNum === 1
        ? "Round 1 — Blind Independent Research"
        : "Round " + rNum + " — Cross-Examination & Convergence";
    const cards = roundsMap.get(rNum).map((t) => {
      const accent = ACCENTS[t.speaker] || "#38bdf8";
      const stanceHtml = t.stance
        ? '<span class="stance-badge stance-' + escapeHtml(t.stance) + '">' + escapeHtml(t.stance) + '</span>'
        : "";
      const durHtml = t.durationMs ? '<span>' + formatDuration(t.durationMs) + '</span>' : (t.streaming ? '<span>live...</span>' : '');
      const posBanner = t.position && !t.streaming
        ? '<div class="pos-banner">' + escapeHtml(t.position) + '</div>'
        : "";
      const bodyText = t.streaming ? t.text : (t.cleanText || t.text);
      const isOpen = OPEN_DETAILS.has(t.id) ? " open" : "";
      const toolsHtml = t.tools && t.tools.length > 0
        ? '<details class="tools-details" data-turn-id="' + escapeHtml(t.id) + '"' + isOpen + '><summary>🔍 ' + t.tools.length + ' research action' + (t.tools.length === 1 ? '' : 's') + '</summary>' +
          '<ul class="tools-list">' + t.tools.map((tl) => '<li>' + escapeHtml(tl) + '</li>').join("") + '</ul></details>'
        : "";
      return (
        '<article class="turn-card ' + (t.speaker === "human" ? "human-card" : "") + '" style="--accent:' + accent + '">' +
          '<div class="turn-head">' +
            '<div class="turn-speaker">' +
              '<span class="speaker-dot"></span>' +
              '<span>' + escapeHtml(t.speakerName) + '</span>' +
            '</div>' +
            '<div class="turn-meta">' + durHtml + stanceHtml + '</div>' +
          '</div>' +
          posBanner +
          '<div class="md-body ' + (t.streaming ? "typing-cursor" : "") + '">' +
            (bodyText ? renderMarkdown(bodyText) : '<em style="color:#64748b;">Investigating & gathering evidence...</em>') +
          '</div>' +
          toolsHtml +
        '</article>'
      );
    }).join("");

    return (
      '<div class="round-section">' +
        '<div class="round-header">' +
          '<span class="round-title">' + escapeHtml(rTitle) + '</span>' +
          '<div class="round-line"></div>' +
        '</div>' +
        '<div class="round-grid">' + cards + '</div>' +
      '</div>'
    );
  }).join("");

  timelineEl.querySelectorAll("details.tools-details").forEach((el) => {
    el.addEventListener("toggle", () => {
      const id = el.getAttribute("data-turn-id");
      if (!id) return;
      if (el.open) OPEN_DETAILS.add(id);
      else OPEN_DETAILS.delete(id);
    });
  });
}

setInterval(() => {
  if (!STATE) return;
  const el = document.getElementById("elapsedLabel");
  if (!el) return;
  if (STATE.phase === "finished" || STATE.phase === "error") {
    el.textContent = "· Total " + formatDuration(STATE.updatedAt - STATE.createdAt);
  } else {
    el.textContent = "· " + formatDuration(Date.now() - STATE.createdAt);
  }
}, 1000);

document.getElementById("copyMdBtn").addEventListener("click", async () => {
  const btn = document.getElementById("copyMdBtn");
  try {
    if (!STANDALONE) {
      const res = await fetch("/api/markdown");
      const md = await res.text();
      await navigator.clipboard.writeText(md);
    } else if (STATE) {
      const lines = ["# Council Debate: " + STATE.topic, ""];
      for (const t of STATE.turns) {
        lines.push("## [Round " + t.round + "] " + t.speakerName + (t.stance ? " (" + t.stance + ")" : ""));
        if (t.position) lines.push("> Position: " + t.position);
        lines.push("", t.cleanText || t.text, "");
      }
      if (STATE.finalSummary) {
        lines.push("## Final Council Verdict", "", STATE.finalSummary);
      }
      await navigator.clipboard.writeText(lines.join("\\n"));
    }
    btn.textContent = "Copied ✓";
    setTimeout(() => (btn.textContent = "Copy Markdown"), 1800);
  } catch {
    btn.textContent = "Copy failed";
  }
});

if (!STANDALONE) {
  const form = document.getElementById("interjectForm");
  const input = document.getElementById("interjectInput");
  const submitBtn = document.getElementById("interjectBtn");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    submitBtn.disabled = true;
    try {
      await fetch("/api/interject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      input.value = "";
    } finally {
      submitBtn.disabled = false;
    }
  });

  const es = new EventSource("/events");
  es.addEventListener("state", (ev) => {
    try {
      STATE = JSON.parse(ev.data);
      renderAll();
    } catch {}
  });
} else {
  renderAll();
}
</script>
</body>
</html>`;
}
