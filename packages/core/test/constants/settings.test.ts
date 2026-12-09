import { describe, expect, it } from "vitest";

import {
  CLIENT_SETTING_KEYS,
  SETTINGS,
  SETTING_KEYS,
  type SettingDefinition,
  clientSettingOrSeed,
  isClientSettingKey,
  isSettingKey,
  matchesSettingType,
  parseClientSettings,
} from "../../src/constants/index.ts";
import { seededSettings } from "./sources.ts";

const def = (key: string): SettingDefinition => SETTINGS[key as keyof typeof SETTINGS];

describe("settings catalogue", () => {
  it("has all 134 seeded keys, 25 of them client-visible", () => {
    expect(SETTING_KEYS).toHaveLength(134);
    expect(CLIENT_SETTING_KEYS).toHaveLength(25);
  });

  it("includes the 0022 rows", () => {
    expect(def("redeem.default_redemption_mode")).toMatchObject({
      seed: "both",
      clientVisible: true,
      decision: "D11",
    });
    expect(def("fp.launch_delay_refund_close_days")).toMatchObject({ seed: 14, clientVisible: false });
    expect(def("referral.attach_window_days")).toMatchObject({
      seed: 7,
      clientVisible: true,
      decision: "D38a",
    });
    expect(def("staff_devices.cleanup_idle_hours")).toMatchObject({ seed: 24, decision: null });
  });

  it("matches every settings seed in supabase/migrations exactly (0019 + 0021 + 0022 + 0023 + 0024)", () => {
    const seeded = seededSettings();
    expect(seeded).toHaveLength(134);
    expect(seeded.filter((s) => s.clientVisible)).toHaveLength(25);
    expect(new Set(SETTING_KEYS)).toEqual(new Set(seeded.map((s) => s.key)));
    for (const s of seeded) {
      const entry = def(s.key);
      expect(entry.seed, s.key).toEqual(s.value);
      expect(entry.clientVisible, s.key).toBe(s.clientVisible);
      expect(entry.decision, s.key).toBe(s.decision);
      expect(entry.description, s.key).toBe(s.description);
      expect(matchesSettingType(entry.type, s.value), s.key).toBe(true);
    }
  });

  it("types integral numbers as integer and string lists as string[]", () => {
    expect(def("account.min_age").type).toBe("integer");
    expect(def("scan.show_photo").type).toBe("boolean");
    expect(def("redeem.default_check_method").type).toBe("string");
    expect(def("offers.frequencies").type).toBe("string[]");
    expect(def("billing.renewal_reminder_days").type).toBe("json");
    expect(def("support.whatsapp_hours").type).toBe("json");
  });

  it("recognises keys", () => {
    expect(isSettingKey("verify.max_attempts")).toBe(true);
    expect(isClientSettingKey("verify.max_attempts")).toBe(false);
    expect(isClientSettingKey("account.min_age")).toBe(true);
    expect(isSettingKey("toString")).toBe(false);
  });
});

describe("matchesSettingType", () => {
  it("checks each type", () => {
    expect(matchesSettingType("integer", 2)).toBe(true);
    expect(matchesSettingType("integer", 2.5)).toBe(false);
    expect(matchesSettingType("number", 2.5)).toBe(true);
    expect(matchesSettingType("number", Number.NaN)).toBe(false);
    expect(matchesSettingType("boolean", "true")).toBe(false);
    expect(matchesSettingType("string", "swipe")).toBe(true);
    expect(matchesSettingType("string[]", ["a", 1])).toBe(false);
    expect(matchesSettingType("json", null)).toBe(true);
    expect(matchesSettingType("json", undefined)).toBe(false);
  });
});

describe("parseClientSettings", () => {
  it("parses the get_client_settings() object", () => {
    const parsed = parseClientSettings({
      "account.min_age": 16,
      "devices.verified_max": 2,
      "offers.audiences": ["students_only", "everyone"],
      "redeem.default_check_method": "swipe",
      "account.non_student_hide_student_offers": true,
      "support.whatsapp_hours": { days: "mon-fri" },
    });
    expect(parsed["account.min_age"]).toBe(16);
    expect(parsed["devices.verified_max"]).toBe(2);
    expect(parsed["offers.audiences"]).toEqual(["students_only", "everyone"]);
    expect(Object.isFrozen(parsed["offers.audiences"])).toBe(true);
    expect(parsed["redeem.default_check_method"]).toBe("swipe");
    expect(parsed["account.non_student_hide_student_offers"]).toBe(true);
    expect(parsed["support.whatsapp_hours"]).toEqual({ days: "mon-fri" });
  });

  it("ignores unknown and server-only keys", () => {
    const parsed = parseClientSettings({
      "made.up": 1,
      "verify.max_attempts": 5,
      "account.min_age": 16,
    });
    expect(Object.keys(parsed)).toEqual(["account.min_age"]);
  });

  it("drops a single bad value without throwing", () => {
    const parsed = parseClientSettings({
      "account.min_age": "16",
      "devices.verified_max": 2.5,
      "offers.frequencies": ["daily", 3],
      "qr.window_seconds": 30,
    });
    expect(parsed).toEqual({ "qr.window_seconds": 30 });
  });

  it("returns {} for anything that is not a plain object", () => {
    for (const raw of [null, undefined, 42, "x", [], [1, 2]]) {
      expect(parseClientSettings(raw)).toEqual({});
    }
  });

  it("falls back to the seed for display only", () => {
    const parsed = parseClientSettings({ "devices.verified_max": 3 });
    expect(clientSettingOrSeed(parsed, "devices.verified_max")).toBe(3);
    expect(clientSettingOrSeed(parsed, "offers.min_cooldown_minutes")).toBe(5);
  });
});
