import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError } from "../src/config.js";
import { EXIT_ERROR } from "../src/cli.js";
import { loadStylesheet } from "../src/load.js";
import { run, writeSheet, type Run } from "./run.js";

const CONFIG_NAME = "themeguard.config.json";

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

describe("descendant palette refusal reads as a stylesheet refusal", () => {
  const css = `${ROOT}\n.dark { ${DARK} }\n.dark body { ${DARK} }\n`;
  const expectRefusal = (r: Run) => {
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.out).toEqual([]);
    expect(r.stderr).toContain(".dark body");
    expect(r.stderr).toContain("descendant of a theme as a component");
    expect(r.stderr).toContain("write it on the theme itself");
    expect(r.stderr).not.toContain(FRAME);
    expect(
      r.stderr.startsWith(
        "themeguard: a palette written on body beneath a theme:",
      ),
    ).toBe(true);
  };

  it("with no config", () => {
    expectRefusal(run(writeSheet(css)));
  });

  it("with a valid config: the same stderr", () => {
    const bare = run(writeSheet(css));
    const withConfig = run(writeSheet(css, '{"suppress": []}'));
    expectRefusal(withConfig);
    expect(withConfig.stderr).toBe(bare.stderr);
  });
});

describe("unnamed-theme refusals with no config say no config governs the sheet", () => {
  const classCss = `${ROOT}\n.dark-mode { ${DARK} }\n`;
  const attrCss = `${ROOT}\n[data-md-color-scheme=slate] { ${DARK} }\n`;

  it("class theme: names the candidate path, the suggestion and that no config exists", () => {
    const path = writeSheet(classCss);
    const r = run(path);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).not.toContain(FRAME);
    expect(r.stderr).toContain(`no themeguard.config.json governs ${path}`);
    expect(r.stderr).toContain(`create ${join(dirname(path), CONFIG_NAME)}`);
    expect(r.stderr).toContain('{"themes": ["dark-mode"]}');
  });

  it("attribute theme: names the candidate path, the suggestion and that no config exists", () => {
    const path = writeSheet(attrCss);
    const r = run(path);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).not.toContain(FRAME);
    expect(r.stderr).toContain(`no themeguard.config.json governs ${path}`);
    expect(r.stderr).toContain(`create ${join(dirname(path), CONFIG_NAME)}`);
    expect(r.stderr).toContain('{"themeAttributes": ["data-md-color-scheme"]}');
  });

  it("an existing config that does not name the theme keeps the config frame", () => {
    const path = writeSheet(classCss, '{"suppress": []}');
    const r = run(path);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toMatch(
      new RegExp(
        `^themeguard: invalid themeguard\\.config\\.json at ${join(dirname(path), CONFIG_NAME).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} — theme block themeguard cannot recognise: \\.dark-mode`,
      ),
    );
    expect(r.stderr).not.toContain("no themeguard.config.json governs");
  });

  it("the loader API keeps the ConfigError name and the candidate path in the message", () => {
    const path = writeSheet(attrCss);
    let thrown: unknown;
    try {
      loadStylesheet(path);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    expect((thrown as Error).name).toBe("ConfigError");
    expect((thrown as Error).message).toContain(
      join(dirname(path), CONFIG_NAME),
    );
  });
});
