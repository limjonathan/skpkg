#!/usr/bin/env node
import { main } from "./cli.js";

// Piping into `head`, `less`, or `grep -q` closes stdout early; that is normal
// usage, not a crash. Exit quietly instead of printing a stack trace.
function handleStreamError(err: NodeJS.ErrnoException): void {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
}

process.stdout.on("error", handleStreamError);
process.stderr.on("error", handleStreamError);

void main(process.argv);
