import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIG_FILENAME, ConfigError, configInDir, configPathFor } from "../src/config.js";
import { scratchDir } from "./fixture.js";

const tmp = scratchDir("config-stat");

describe("configPathFor — a candidate the walk cannot stat is an error, never a skip", () => {
  it("a stylesheet path whose parent is a FILE (ENOTDIR) throws a ConfigError naming the candidate, instead of walking on to an ancestor's config", () => {
    // An ancestor config exists: a walk that treated every stat failure as
    // "absent" would continue upward and silently adopt it.
    const ancestor = join(tmp, CONFIG_FILENAME);
    writeFileSync(ancestor, JSON.stringify({ suppress: [] }), "utf8");
    // Control: the walk from a sibling directory finds that ancestor.
    const sibling = join(tmp, "sibling");
    mkdirSync(sibling, { recursive: true });
    expect(configPathFor(join(sibling, "sheet.css"))).toBe(ancestor);

    // Action: the stylesheet's "directory" is a regular file, so statting
    // `<file>/themeguard.config.json` fails with ENOTDIR, not ENOENT.
    const notADir = join(tmp, "not-a-dir.css");
    writeFileSync(notADir, "", "utf8");
    const candidate = join(notADir, CONFIG_FILENAME);
    let thrown: unknown;
    try {
      configPathFor(join(notADir, "sheet.css"));
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as ConfigError).path).toBe(candidate);
    expect((thrown as ConfigError).message).toContain("could not be read");
    expect((thrown as ConfigError).message).toContain("ENOTDIR");
  });
});

describe("configInDir — the one config-candidate stat", () => {
  it("returns null for a directory with no config, the candidate path for one that has it, and throws a ConfigError on a non-ENOENT stat failure", () => {
    const empty = join(tmp, "in-dir-empty");
    mkdirSync(empty, { recursive: true });
    expect(configInDir(empty)).toBeNull();

    const withConfig = join(tmp, "in-dir-with-config");
    mkdirSync(withConfig, { recursive: true });
    writeFileSync(join(withConfig, CONFIG_FILENAME), "{}", "utf8");
    expect(configInDir(withConfig)).toBe(join(withConfig, CONFIG_FILENAME));

    // `<regular file>/x/themeguard.config.json` fails with ENOTDIR, not ENOENT.
    const regularFile = join(tmp, "in-dir-regular-file");
    writeFileSync(regularFile, "", "utf8");
    const dir = join(regularFile, "x");
    let thrown: unknown;
    try {
      configInDir(dir);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as ConfigError).path).toBe(join(dir, CONFIG_FILENAME));
    expect((thrown as ConfigError).message).toContain("could not be read");
    expect((thrown as ConfigError).message).toContain("ENOTDIR");
  });
});
