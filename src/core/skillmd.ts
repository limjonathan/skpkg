import { parse as parseYaml } from "yaml";
import { SkpkgUserError } from "./errors.js";

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
}

export function parseFrontmatter(content: string): Frontmatter {
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("---")) {
    return { data: {}, body: content };
  }
  const end = trimmed.indexOf("\n---", 3);
  if (end === -1) {
    throw new SkpkgUserError("SKILL.md has unterminated frontmatter block");
  }
  const yamlBlock = trimmed.slice(4, end);
  let parsed: unknown;
  try {
    parsed = parseYaml(yamlBlock);
  } catch (err) {
    throw new SkpkgUserError(`invalid frontmatter YAML: ${(err as Error).message}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SkpkgUserError("frontmatter must be a YAML mapping");
  }
  const after = trimmed.slice(end + 4);
  return {
    data: parsed as Record<string, unknown>,
    body: after.replace(/^\n/, "")
  };
}
