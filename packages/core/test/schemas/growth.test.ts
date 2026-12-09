import { describe, expect, it } from "vitest";
import { GooglePlaceId, WaitlistJoinReq, WaitlistJoinRes, WaitlistSource } from "../../src/schemas/growth.ts";
import { U1 } from "./fixtures.ts";

describe("WaitlistJoinReq (Appendix A §A11 waitlist-join)", () => {
  it("join: the launch alert is unticked by default and the email is lower-cased", () => {
    const parsed = WaitlistJoinReq.parse({
      action: "join",
      city_name: " Exeter ",
      email: " Sam@Example.ORG ",
    });
    expect(parsed).toEqual({
      action: "join",
      city_name: "Exeter",
      email: "sam@example.org",
      launch_alert_opt_in: false,
      general_updates_opt_in: false,
    });
  });

  it("join: the general-updates box is optional, unticked by default and boolean only (OQ-GAP-115)", () => {
    const parsed = WaitlistJoinReq.parse({ action: "join", city_name: "Bath", general_updates_opt_in: true });
    expect(parsed.action === "join" && parsed.general_updates_opt_in).toBe(true);
    expect(
      WaitlistJoinReq.safeParse({ action: "join", city_name: "Bath", general_updates_opt_in: "yes" }).success,
    ).toBe(false);
  });

  it("join: accepts a known city id with the box ticked and a wording version", () => {
    const parsed = WaitlistJoinReq.parse({
      action: "join",
      city_id: U1,
      launch_alert_opt_in: true,
      consent_version: "waitlist-1.0",
    });
    expect(parsed.action === "join" && parsed.launch_alert_opt_in).toBe(true);
  });

  it("join: refuses a bad email, an over-long city name and an over-long CAPTCHA token", () => {
    expect(
      WaitlistJoinReq.safeParse({ action: "join", city_name: "Bath", email: "not-an-email" }).success,
    ).toBe(false);
    expect(WaitlistJoinReq.safeParse({ action: "join", city_name: "x".repeat(81) }).success).toBe(false);
    expect(
      WaitlistJoinReq.safeParse({ action: "join", city_name: "Bath", captcha_token: "t".repeat(2049) })
        .success,
    ).toBe(false);
  });

  it("alert_off needs a waitlist id", () => {
    expect(WaitlistJoinReq.safeParse({ action: "alert_off" }).success).toBe(false);
    expect(WaitlistJoinReq.parse({ action: "alert_off", waitlist_id: U1 })).toEqual({
      action: "alert_off",
      waitlist_id: U1,
    });
  });

  it("suggest: trims the name and checks the place id and reason lengths", () => {
    const parsed = WaitlistJoinReq.parse({
      action: "suggest",
      business_name: "  Bath Beans ",
      google_place_id: "ChIJ2aB3cD4eF5gH6iJ7",
      reason: "Great flat whites",
    });
    expect(parsed.action === "suggest" && parsed.business_name).toBe("Bath Beans");
    expect(WaitlistJoinReq.safeParse({ action: "suggest", business_name: "" }).success).toBe(false);
    expect(WaitlistJoinReq.safeParse({ action: "suggest", business_name: "x".repeat(121) }).success).toBe(
      false,
    );
    expect(
      WaitlistJoinReq.safeParse({ action: "suggest", business_name: "Cafe", reason: "r".repeat(501) })
        .success,
    ).toBe(false);
  });

  it("refuses an unknown action", () => {
    expect(WaitlistJoinReq.safeParse({ action: "subscribe" }).success).toBe(false);
  });
});

describe("GooglePlaceId and WaitlistSource", () => {
  it("accepts 10–300 URL-safe characters only", () => {
    expect(GooglePlaceId.safeParse("ChIJ2aB3cD").success).toBe(true);
    expect(GooglePlaceId.safeParse("short").success).toBe(false);
    expect(GooglePlaceId.safeParse("x".repeat(301)).success).toBe(false);
    expect(GooglePlaceId.safeParse("ChIJ 2aB3cD4e").success).toBe(false);
  });

  it("lists the two sources", () => {
    expect(WaitlistSource.options).toEqual(["student_app", "web"]);
  });
});

describe("WaitlistJoinRes", () => {
  it("parses each action's response", () => {
    expect(
      WaitlistJoinRes.parse({
        action: "join",
        already_joined: false,
        city_name: "Bath",
        city_slug: "bath",
        launch_alert: true,
      }).action,
    ).toBe("join");
    expect(WaitlistJoinRes.parse({ action: "alert_off", launch_alert: false }).action).toBe("alert_off");
    expect(WaitlistJoinRes.parse({ action: "suggest", status: "received", merged: true }).action).toBe(
      "suggest",
    );
    expect(WaitlistJoinRes.safeParse({ action: "alert_off", launch_alert: true }).success).toBe(false);
  });
});
