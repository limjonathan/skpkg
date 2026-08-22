import { existsSync } from "node:fs";
import { hashSkillDir } from "./installer.js";

export interface IntegrityFinding {
  pack: string;
  name: string;
  status: "ok" | "modified" | "missing" | "unverifiable";
  detail?: string;
}

export interface AuditSkill {
  pack: string;
  name: string;
  hash: string;
  installedTo: string[];
}

export async function auditIntegrity(skills: AuditSkill[]): Promise<IntegrityFinding[]> {
  const findings: IntegrityFinding[] = [];
  for (const skill of skills) {
    const primary = skill.installedTo[0];
    if (!primary || !existsSync(primary)) {
      findings.push({ pack: skill.pack, name: skill.name, status: "missing", detail: primary });
      continue;
    }
    const current = await hashSkillDir(primary);
    if (current === skill.hash) {
      findings.push({ pack: skill.pack, name: skill.name, status: "ok" });
    } else {
      findings.push({
        pack: skill.pack,
        name: skill.name,
        status: "modified",
        detail: "installed content differs from locked hash — manual edit or tampering"
      });
    }
  }
  return findings.sort((a, b) => a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name));
}

export function hasBlockingFindings(findings: IntegrityFinding[]): boolean {
  return findings.some((f) => f.status === "modified" || f.status === "missing");
}
