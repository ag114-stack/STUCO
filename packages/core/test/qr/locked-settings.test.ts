import { describe, expect, it } from "vitest";

import { SETTINGS, type SettingDefinition } from "../../src/constants/index.ts";
import {
  BACKUP_WINDOW_SECONDS,
  QR_LOCKED_SETTINGS,
  QR_WINDOW_SECONDS,
  QR_WINDOW_TOLERANCE,
  TRAINING_QR_TOKEN,
  parseToken,
} from "../../src/qr/index.ts";
import { allMigrations, stripLineComments } from "../domain/sql.ts";

/** `settings_qr_*_locked` CHECKs in the migrations (ruling R7): key → locked number. */
function lockedSettingChecks(): Record<string, number> {
  const out: Record<string, number> = {};
  const pattern =
    /constraint (settings_qr_\w+_locked)\s+check \(key <> '([^']+)' or value = '(\d+)'::jsonb\)/g;
  for (const [, sql] of allMigrations()) {
    for (const match of stripLineComments(sql).matchAll(pattern)) out[match[2] ?? ""] = Number(match[3]);
  }
  return out;
}

describe("QR format settings are locked (OQ-GAP-23)", () => {
  it("locks the three format constants", () => {
    expect(QR_LOCKED_SETTINGS).toEqual({
      "qr.window_seconds": QR_WINDOW_SECONDS,
      "qr.window_tolerance": QR_WINDOW_TOLERANCE,
      "qr.backup_window_seconds": BACKUP_WINDOW_SECONDS,
    });
  });

  it("marks exactly those settings locked, with seeds equal to the constants", () => {
    const locked = Object.entries(SETTINGS as Record<string, SettingDefinition>).filter(
      ([, def]) => def.locked === true,
    );
    expect(Object.fromEntries(locked.map(([key, def]) => [key, def.seed]))).toEqual(QR_LOCKED_SETTINGS);
  });

  it("matches the settings_qr_*_locked CHECKs in 0022 (needs 0022)", () => {
    expect(lockedSettingChecks()).toEqual(QR_LOCKED_SETTINGS);
  });
});

describe("training token", () => {
  it("is never a valid S1 token", () => {
    expect(TRAINING_QR_TOKEN).toBe("STUCO-TRAINING-1");
    expect(parseToken(TRAINING_QR_TOKEN).ok).toBe(false);
  });
});
