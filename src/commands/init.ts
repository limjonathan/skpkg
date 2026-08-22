import { SkpkgUserError } from "../core/errors.js";
import { initProject } from "../core/project.js";
import { detectAgents } from "../core/agents.js";

export async function runInit(projectDir: string, agents: string[]): Promise<string[]> {
  const chosen =
    agents.length > 0 ? agents : detectAgentsFromHome().length > 0 ? detectAgentsFromHome() : ["shared"];
  try {
    await initProject(projectDir, chosen);
  } catch (err) {
    if (err instanceof SkpkgUserError) throw err;
    throw new SkpkgUserError(`init failed: ${(err as Error).message}`);
  }
  return chosen;
}

import { homedir } from "node:os";

function detectAgentsFromHome(): ReturnType<typeof detectAgents> {
  return detectAgents(homedir());
}
