import { audit } from "../src/audit.js";
import { resolveCss } from "../src/resolve.js";

export const summariseFindings = (css: string) => {
  const r = audit(resolveCss(css));
  return {
    themes: r.coverage.map((c) => c.theme),
    findings: r.findings.map((f) => `${f.rule}: ${f.message}`).sort(),
  };
};

export const summariseCollisions = (css: string) => {
  const r = audit(resolveCss(css));
  return {
    themes: r.coverage.map((c) => c.theme),
    collisions: r.findings
      .filter((f) => f.rule === "collision")
      .map((f) => `${f.theme}: ${f.tokens.join(" == ")}`)
      .sort(),
  };
};
