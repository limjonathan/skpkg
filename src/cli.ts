#!/usr/bin/env node
import { Command } from "commander";
import { createRequire } from "node:module";
import { SkpkgError } from "./core/errors.js";
import { resolveContext } from "./commands/context.js";
import { runInit } from "./commands/init.js";
import { runAdd } from "./commands/add.js";
import { runInstall } from "./commands/install.js";
import { runRemove } from "./commands/remove.js";
import { runList } from "./commands/list.js";
import { runSearch } from "./commands/search.js";
import { runDoctor } from "./commands/doctor.js";
import { runAudit } from "./commands/audit.js";
import { runOutdated } from "./commands/outdated.js";
import { runUpdate } from "./commands/update.js";

const require = createRequire(import.meta.url);
const { version: pkgVersion } = require("../package.json") as { version: string };

const program = new Command();

program
  .name("skpkg")
  .description("Package manager for AI agent skill packs — git-native registry, lockfile, conflict resolution")
  .version(pkgVersion);

program
  .command("init")
  .description("create a skpkg.json in the current directory")
  .option("-a, --agents <agents>", "comma-separated agent targets (default: auto-detect installed agents)")
  .action(async (opts: { agents?: string }) => {
    const agents = opts.agents ? opts.agents.split(",").map((a) => a.trim()) : [];
    const chosen = await runInit(process.cwd(), agents);
    process.stdout.write(`created skpkg.json (agents: ${chosen.join(", ")})\n`);
  });

program
  .command("add")
  .description("add a pack by registry name[@range] or git url")
  .argument("<specs...>")
  .action(async (specs: string[]) => {
    const ctx = await resolveContext(process.cwd());
    for (const spec of specs) {
      const result = await runAdd(ctx, spec);
      process.stdout.write(`installed ${result.installedSkills.join(", ")}\n`);
    }
  });

program
  .command("install")
  .description("install exactly what skpkg.lock pins")
  .action(async () => {
    const ctx = await resolveContext(process.cwd());
    const result = await runInstall(ctx);
    process.stdout.write(`installed ${result.installedSkills.length} skills\n`);
  });

program
  .command("remove")
  .description("remove a pack and its exclusively-owned skills")
  .argument("<pack>")
  .action(async (pack: string) => {
    const ctx = await resolveContext(process.cwd());
    const removed = await runRemove(ctx, pack);
    if (removed.length > 0) {
      process.stdout.write(`removed ${removed.join(", ")}\n`);
    }
  });

program
  .command("list")
  .description("list locked packs and installed skills")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const ctx = await resolveContext(process.cwd());
    runList(ctx, opts.json === true);
  });

program
  .command("search")
  .description("search the registry index")
  .argument("<query>")
  .action(async (query: string) => {
    const ctx = await resolveContext(process.cwd());
    await runSearch(ctx, query);
  });

program
  .command("info")
  .description("show registry entry details for a pack")
  .argument("<pack>")
  .action(async (pack: string) => {
    const ctx = await resolveContext(process.cwd());
    await runSearch(ctx, pack, { exact: true });
  });

program
  .command("outdated")
  .description("list packs with newer versions available")
  .option("--json", "machine-readable output")
  .action(async (opts: { json?: boolean }) => {
    const ctx = await resolveContext(process.cwd());
    const exitCode = await runOutdated(ctx, opts.json === true);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

program
  .command("update")
  .description("move packs forward; with no args, updates all dependencies")
  .argument("[packs...]")
  .option("--latest", "ignore the manifest range and jump to the newest version")
  .action(async (packs: string[], opts: { latest?: boolean }) => {
    const ctx = await resolveContext(process.cwd());
    await runUpdate(ctx, packs, { latest: opts.latest === true });
  });

program
  .command("doctor")
  .description("inspect agent targets and project health")
  .action(async () => {
    const ctx = await resolveContext(process.cwd());
    await runDoctor(ctx);
  });

program
  .command("audit")
  .description("check advisories and verify installed skill integrity")
  .action(async () => {
    const ctx = await resolveContext(process.cwd());
    const exitCode = await runAudit(ctx);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

export async function main(argv: string[]): Promise<void> {
  try {
    await program.parseAsync(argv);
  } catch (err) {
    if (err instanceof SkpkgError) {
      process.stderr.write(`error: ${err.message}\n`);
      process.exitCode = err.exitCode;
      return;
    }
    throw err;
  }
}
