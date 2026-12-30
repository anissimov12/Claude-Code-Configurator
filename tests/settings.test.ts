/* tests/settings.test.ts */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";

const DATA_DIR = mkdtempSync(join(tmpdir(), "ccfg-settings-test-"));
process.env.CCFG_DATA_DIR = DATA_DIR;

const { toolSearchDisabled, withToolSearchEnv, PRIVACY_FLAGS } = await import("../src/cli/data/settings.ts");

afterAll(() => {
  try {
    rmSync(DATA_DIR, { recursive: true, force: true });
  } catch {}
});

describe("ToolSearch environment setting", () => {
  test("either tool list can disable ToolSearch", () => {
    expect(toolSearchDisabled(["ToolSearch"], {})).toBe(true);
    expect(toolSearchDisabled([], { permissions: { deny: ["ToolSearch"] } })).toBe(true);
    expect(toolSearchDisabled([], { permissions: { deny: ["Bash(rm *)"] } })).toBe(false);
  });

  test("the env flag is synchronized without dropping other settings", () => {
    const cfg = { env: { KEEP: "yes" }, permissions: { deny: ["ToolSearch"] } };
    expect(withToolSearchEnv(cfg, true)).toEqual({
      env: { KEEP: "yes", ENABLE_TOOL_SEARCH: "false" },
      permissions: { deny: ["ToolSearch"] },
    });
    expect(withToolSearchEnv(cfg, false)).toEqual({
      env: { KEEP: "yes", ENABLE_TOOL_SEARCH: "true" },
      permissions: { deny: ["ToolSearch"] },
    });
  });
});

describe("Privacy environment settings", () => {
  test("feedback commands are included in Privacy: disable everything", () => {
    expect(PRIVACY_FLAGS.some((s) => s.key === "DISABLE_FEEDBACK_COMMAND")).toBe(true);
  });
});
