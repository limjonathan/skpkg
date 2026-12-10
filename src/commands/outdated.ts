import type { CliContext } from "./context.js";
import { findOutdated, type OutdatedEntry } from "../core/upgrade.js";

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

export async function runOutdated(ctx: CliContext, asJson: boolean): Promise<number> {
  const rows = await findOutdated(ctx);

  if (asJson) {
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
  } else if (rows.length === 0) {
    process.stdout.write("no packs locked\n");
  } else {
    const table = rows.map((row) => [
      row.pack,
      row.current ?? "—",
      row.latest ?? "—",
      describe(row)
    ]);
    const headers = ["PACK", "CURRENT", "LATEST", "STATUS"];
    const widths = headers.map((h, i) =>
      Math.max(h.length, ...table.map((r) => r[i].length))
    );
    const line = (cells: string[]) =>
      `${cells.map((c, i) => pad(c, widths[i])).join("  ").trimEnd()}\n`;
    process.stdout.write(line(headers));
    for (const cells of table) process.stdout.write(line(cells));
  }

  return rows.some((r) => r.status === "outdated") ? 1 : 0;
}

function describe(row: OutdatedEntry): string {
  switch (row.status) {
    case "outdated":
      return row.latestCompatible && row.latestCompatible !== row.latest
        ? `outdated (compatible: ${row.latestCompatible})`
        : "outdated";
    case "pinned":
      return "pinned git ref";
    case "unknown":
      return "not in registry";
    default:
      return "current";
  }
}
