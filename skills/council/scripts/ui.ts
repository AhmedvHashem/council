import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DebateSessionState } from "./types";

const TEMPLATE_PATH = join(import.meta.dir, "ui.html");

export function renderDebateHtml(
  initialState?: DebateSessionState,
  standalone = false
): string {
  const tpl = readFileSync(TEMPLATE_PATH, "utf-8");
  const bootstrapJson = initialState
    ? JSON.stringify(initialState)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029")
    : "null";

  // Use function replacers so `$&` or `$'` inside agent responses are never interpreted as String.replace patterns!
  return tpl
    .replace("/*__STANDALONE__*/ false", () => (standalone ? "true" : "false"))
    .replace("/*__BOOTSTRAP_STATE__*/ null", () => bootstrapJson);
}
