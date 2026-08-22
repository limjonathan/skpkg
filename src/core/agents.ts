import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AgentName } from "./manifest.js";

export interface AgentTarget {
  agent: AgentName;
  dir: string;
}

export interface AgentDirConfig {
  globalDir?: string;
  projectDir?: string;
}

export type AgentOverrides = Record<string, AgentDirConfig>;

const DEFAULT_TABLE: Record<AgentName, AgentDirConfig> = {
  "claude-code": { globalDir: "~/.claude/skills", projectDir: ".claude/skills" },
  opencode: { globalDir: "~/.opencode/skills", projectDir: ".opencode/skills" },
  codex: { globalDir: "~/.codex/skills", projectDir: ".codex/skills" },
  cursor: { globalDir: "~/.cursor/skills", projectDir: ".cursor/skills" },
  shared: { globalDir: "~/.agents/skills", projectDir: ".agents/skills" }
};

function expandHome(dir: string, home: string): string {
  if (dir === "~") return home;
  if (dir.startsWith("~/")) return join(home, dir.slice(2));
  return dir;
}

export function resolveAgentTargets(
  requests: Array<AgentName | { agent: AgentName; scope: "global" | "project" }>,
  ctx: { home: string; projectDir: string | null; overrides?: AgentOverrides }
): AgentTarget[] {
  const seen = new Set<string>();
  const targets: AgentTarget[] = [];

  for (const req of requests) {
    const agent = typeof req === "string" ? req : req.agent;
    const scope = typeof req === "string" ? ("global" as const) : req.scope;
    if (!(agent in DEFAULT_TABLE)) {
      throw new Error(`unknown agent "${agent}" — valid: ${Object.keys(DEFAULT_TABLE).join(", ")}`);
    }
    const cfg = ctx.overrides?.[agent] ?? DEFAULT_TABLE[agent];
    let rawDir: string;
    if (scope === "project") {
      if (!ctx.projectDir) {
        throw new Error(`project scope requested for ${agent} but no project directory available`);
      }
      rawDir = cfg.projectDir ?? DEFAULT_TABLE[agent].projectDir!;
      targets.push({ agent, dir: join(ctx.projectDir, rawDir) });
      continue;
    }
    rawDir = cfg.globalDir ?? DEFAULT_TABLE[agent].globalDir!;
    const dir = expandHome(rawDir, ctx.home);
    const key = `${dir}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ agent, dir });
  }

  return targets;
}

const DETECT_DIRS: Array<{ agent: AgentName; rel: string }> = [
  { agent: "claude-code", rel: ".claude/skills" },
  { agent: "opencode", rel: ".opencode/skills" },
  { agent: "codex", rel: ".codex/skills" },
  { agent: "cursor", rel: ".cursor/skills" },
  { agent: "shared", rel: ".agents/skills" }
];

export function detectAgents(home: string): AgentName[] {
  return DETECT_DIRS.filter((d) => existsSync(join(home, d.rel))).map((d) => d.agent);
}
