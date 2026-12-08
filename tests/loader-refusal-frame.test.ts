import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConfigError } from "../src/config.js";
import { EXIT_ERROR, runCli, type CliIo } from "../src/cli.js";
import { loadStylesheet } from "../src/load.js";

/**
 * The loader's exit-2 refusals about a STYLESHEET (an unnamed palette variant,
 * a palette written on body beneath a theme) must not wear the
 * `invalid themeguard.config.json at …` frame when no config is at fault.
 */

const NAMES = ["--bg", "--fg", "--accent", "--accent-fg"];
const palette = (values: string[]) =>
  NAMES.map((n, i) => `${n}: ${values[i]};`).join(" ");
const ROOT = `:root { ${palette(["#ffffff", "#101010", "#2255cc", "#fafafa"])} }`;
const DARK = palette(["#0a0a0a", "#f5f5f5", "#88aaff", "#050505"]);
const FRAME = "invalid themeguard.config.json";

let dir: string;
let n = 0;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "themeguard-frame-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const setup = (css: string, config?: string) => {
  n += 1;
  const sub = join(dir, `case${n}`);
  mkdirSync(sub);
  const path = join(sub, "file.css");
  writeFileSync(path, css, "utf8");
  if (config !== undefined)
    writeFileSync(join(sub, "themeguard.config.json"), config, "utf8");
  return { sub, path };
};

const run = (path: string) => {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l) };
  return { code: runCli([path], io), out, err: err.join("\n") };
};

describe("descendant palette refusal reads as a stylesheet refusal", () => {
  const css = `${ROOT}\n.dark { ${DARK} }\n.dark body { ${DARK} }\n`;
  const expectRefusal = (r: ReturnType<typeof run>) => {
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.out).toEqual([]);
    expect(r.err).toContain(".dark body");
    expect(r.err).toContain("descendant of a theme as a component");
    expect(r.err).toContain("write it on the theme itself");
    expect(r.err).not.toContain(FRAME);
    expect(
      r.err.startsWith(
        "themeguard: a palette written on body beneath a theme:",
      ),
    ).toBe(true);
  };

  it("with no config", () => {
    expectRefusal(run(setup(css).path));
  });

  it("with a valid config: the same stderr", () => {
    const bare = run(setup(css).path);
    const withConfig = run(setup(css, '{"suppress": []}').path);
    expectRefusal(withConfig);
    expect(withConfig.err).toBe(bare.err);
  });
});

describe("unnamed-theme refusals with no config say no config governs the sheet", () => {
  const classCss = `${ROOT}\n.dark-mode { ${DARK} }\n`;
  const attrCss = `${ROOT}\n[data-md-color-scheme=slate] { ${DARK} }\n`;

  it("class theme: names the candidate path, the suggestion and that no config exists", () => {
    const { sub, path } = setup(classCss);
    const r = run(path);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.err).not.toContain(FRAME);
    expect(r.err).toContain(`no themeguard.config.json governs ${path}`);
    expect(r.err).toContain(`create ${join(sub, "themeguard.config.json")}`);
    expect(r.err).toContain('{"themes": ["dark-mode"]}');
  });

  it("attribute theme: names the candidate path, the suggestion and that no config exists", () => {
    const { sub, path } = setup(attrCss);
    const r = run(path);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.err).not.toContain(FRAME);
    expect(r.err).toContain(`no themeguard.config.json governs ${path}`);
    expect(r.err).toContain(`create ${join(sub, "themeguard.config.json")}`);
    expect(r.err).toContain('{"themeAttributes": ["data-md-color-scheme"]}');
  });

  it("an existing config that does not name the theme keeps the config frame", () => {
    const { sub, path } = setup(classCss, '{"suppress": []}');
    const r = run(path);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.err).toMatch(
      new RegExp(
        `^themeguard: invalid themeguard\\.config\\.json at ${join(sub, "themeguard.config.json").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} — theme block themeguard cannot recognise: \\.dark-mode`,
      ),
    );
    expect(r.err).not.toContain("no themeguard.config.json governs");
  });

  it("the loader API keeps the ConfigError name and the candidate path in the message", () => {
    const { sub, path } = setup(attrCss);
    let thrown: unknown;
    try {
      loadStylesheet(path);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as Error).name).toBe("ConfigError");
    expect((thrown as Error).message).toContain(
      join(sub, "themeguard.config.json"),
    );
  });
});
