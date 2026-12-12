import { describe, expect, it } from "vitest";
import { attributeTokenRegex } from "../src/parse.js";

/**
 * The one attribute-selector token grammar behind the three readers
 * (attributeThemePattern, attributeThemeSubject, operatorAttributeSubject).
 */
describe("attributeTokenRegex", () => {
  it("anchored: rejects a token with text outside the brackets", () => {
    const re = attributeTokenRegex("name", true);
    expect("[data-skin=warm]".match(re)?.[1]).toBe("data-skin");
    expect("x[data-skin=warm]".match(re)).toBeNull();
    expect("[data-skin=warm]x".match(re)).toBeNull();
  });

  it("unanchored: finds the token inside a whole selector and captures the value", () => {
    const re = attributeTokenRegex("value", false, ["data-theme"]);
    expect(".a[data-theme=\"dark\" i] .b".match(re)?.[1]).toBe("dark");
  });

  it("name-operator: captures the name then the operator", () => {
    const m = "[data-theme*=dark]".match(attributeTokenRegex("name-operator", true));
    expect([m?.[1], m?.[2]]).toEqual(["data-theme", "*="]);
  });
});
