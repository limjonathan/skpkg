import { describe, expect, it } from "vitest";
import { resolveDependencies } from "../../src/core/resolver.js";
import type { PackCandidate, ResolvedPack } from "../../src/core/resolver.js";

const candidate = (name: string, versions: string[], deps: Record<string, string> = {}): PackCandidate => ({
  name,
  versions: versions.map((v) => ({ version: v, ref: `v${v}`, commit: `${name}-${v}` })),
  dependencies: deps
});

describe("resolveDependencies", () => {
  it("resolves a single range to the highest matching version", () => {
    const r = resolveDependencies({ packs: { a: "^1.0.0" } }, { candidates: [candidate("a", ["1.0.0", "1.2.0", "2.0.0"])] });
    expect(r.packs.a.version).toBe("1.2.0");
    expect(r.packs.a.commit).toBe("a-1.2.0");
  });

  it("resolves multiple independent packs", () => {
    const r = resolveDependencies(
      { packs: { a: "^1.0.0", b: "~2.1.0" } },
      { candidates: [candidate("a", ["1.0.0", "1.5.0"]), candidate("b", ["2.1.3", "2.2.0"])] }
    );
    expect(r.packs.a.version).toBe("1.5.0");
    expect(r.packs.b.version).toBe("2.1.3");
  });

  it("walks transitive dependencies", () => {
    const r = resolveDependencies(
      { packs: { a: "*" } },
      { candidates: [candidate("a", ["1.0.0"], { b: "^2.0.0" }), candidate("b", ["2.3.0"])] }
    );
    expect(Object.keys(r.packs).sort()).toEqual(["a", "b"]);
    expect(r.packs.b.version).toBe("2.3.0");
  });

  it("picks one version satisfying two dependents' ranges", () => {
    const r = resolveDependencies(
      { packs: { a: "*", c: "*" } },
      {
        candidates: [
          candidate("a", ["1.0.0"], { shared: "^1.0.0" }),
          candidate("c", ["1.0.0"], { shared: "^1.4.0" }),
          candidate("shared", ["1.2.0", "1.5.0"])
        ]
      }
    );
    expect(r.packs.shared.version).toBe("1.5.0");
  });

  it("fails when no version satisfies the constraint", () => {
    expect(() =>
      resolveDependencies({ packs: { a: "^3.0.0" } }, { candidates: [candidate("a", ["1.0.0", "2.0.0"])] })
    ).toThrow(/no version of "a" satisfies/i);
  });

  it("fails when dependency pack is unknown", () => {
    expect(() =>
      resolveDependencies({ packs: { a: "*" } }, { candidates: [candidate("a", ["1.0.0"], { ghost: "^1.0.0" })] })
    ).toThrow(/unknown pack "ghost"/i);
  });

  it("fails when two dependents have incompatible ranges", () => {
    expect(() =>
      resolveDependencies(
        { packs: { a: "*", c: "*" } },
        {
          candidates: [
            candidate("a", ["1.0.0"], { shared: "^1.0.0" }),
            candidate("c", ["1.0.0"], { shared: "^2.0.0" }),
            candidate("shared", ["1.5.0", "2.5.0"])
          ]
        }
      )
    ).toThrow(/conflict/i);
  });

  it("respects pinned git refs without semver resolution", () => {
    const r = resolveDependencies(
      { gitRefs: { mine: { repoUrl: "https://x/y.git", ref: "v9.9.9", path: "." } } },
      { candidates: [] }
    );
    expect(r.packs.mine).toMatchObject({ resolved: "https://x/y.git", ref: "v9.9.9", source: "git-ref" });
  });
});
