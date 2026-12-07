import { describe, expect, expectTypeOf, it } from "vitest";
import {
  FEED_REFETCH_DISTANCE_M,
  hashFilters,
  queryKeys,
  STALE_TIME_MS,
  type StucoQueryKey,
} from "../queries/keys.ts";

describe("query keys (docs/architecture/mobile.md §4.3)", () => {
  it("produce exactly the documented shapes", () => {
    expect(queryKeys.feed.list("city-1", "f00d")).toEqual(["feed", "city-1", "f00d"]);
    expect(queryKeys.offer.detail("o1")).toEqual(["offer", "o1"]);
    expect(queryKeys.branch.detail("b1")).toEqual(["branch", "b1"]);
    expect(queryKeys.wallet.user("u1")).toEqual(["wallet", "u1"]);
    expect(queryKeys.punch.user("u1")).toEqual(["punch", "u1"]);
    expect(queryKeys.cases.mine()).toEqual(["cases", "mine"]);
    expect(queryKeys.biz.offersByStatus("biz1", "live")).toEqual(["biz", "biz1", "offers", "live"]);
    expect(queryKeys.settings.all).toEqual(["settings"]);
    expect(queryKeys.flags.all).toEqual(["flags"]);
    expect(queryKeys.appConfig.all).toEqual(["app_config"]);
  });

  it("are hierarchical: every broader key is a prefix of the narrower ones", () => {
    const isPrefix = (prefix: readonly unknown[], key: readonly unknown[]) =>
      prefix.length <= key.length && prefix.every((part, i) => key[i] === part);
    expect(isPrefix(queryKeys.feed.all, queryKeys.feed.city("c"))).toBe(true);
    expect(isPrefix(queryKeys.feed.city("c"), queryKeys.feed.list("c", "h"))).toBe(true);
    expect(isPrefix(queryKeys.offer.all, queryKeys.offer.detail("o"))).toBe(true);
    expect(isPrefix(queryKeys.branch.all, queryKeys.branch.detail("b"))).toBe(true);
    expect(isPrefix(queryKeys.wallet.all, queryKeys.wallet.user("u"))).toBe(true);
    expect(isPrefix(queryKeys.punch.all, queryKeys.punch.user("u"))).toBe(true);
    expect(isPrefix(queryKeys.cases.all, queryKeys.cases.mine())).toBe(true);
    expect(isPrefix(queryKeys.biz.all, queryKeys.biz.business("x"))).toBe(true);
    expect(isPrefix(queryKeys.biz.business("x"), queryKeys.biz.offers("x"))).toBe(true);
    expect(isPrefix(queryKeys.biz.offers("x"), queryKeys.biz.offersByStatus("x", "draft"))).toBe(true);
  });

  it("are readonly tuples", () => {
    expectTypeOf(queryKeys.feed.list("c", "h")).toEqualTypeOf<readonly ["feed", string, string]>();
    expectTypeOf(queryKeys.cases.mine()).toEqualTypeOf<readonly ["cases", "mine"]>();
    expectTypeOf(queryKeys.appConfig.all).toEqualTypeOf<readonly ["app_config"]>();
    expectTypeOf(queryKeys.offer.detail("o")).toExtend<StucoQueryKey>();
    // @ts-expect-error status must be a content_status value
    queryKeys.biz.offersByStatus("x", "bogus");
  });

  it("uses distinct roots for every family", () => {
    const roots = Object.values(queryKeys).map((family) => family.all[0]);
    expect(new Set(roots).size).toBe(roots.length);
  });
});

describe("cache rules (docs/architecture/mobile.md §4.3)", () => {
  it("match the documented staleTime values", () => {
    expect(STALE_TIME_MS).toEqual({
      feed: 60_000,
      offer: 30_000,
      wallet: 0,
      punch: 0,
      branch: 300_000,
      settings: 600_000,
      flags: 600_000,
      appConfig: 3_600_000,
    });
    expect(FEED_REFETCH_DISTANCE_M).toBe(300);
  });
});

describe("hashFilters", () => {
  it("is stable across key and array order and ignores undefined and empty arrays", () => {
    const a = hashFilters({
      category: ["food", "drink"],
      open_now: true,
      sort: "distance",
      q: undefined,
      tags: [],
    });
    const b = hashFilters({ sort: "distance", open_now: true, category: ["drink", "food"] });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes when a filter changes and handles non-ASCII", () => {
    expect(hashFilters({ sort: "distance" })).not.toBe(hashFilters({ sort: "newest" }));
    expect(hashFilters({ name: "café" })).not.toBe(hashFilters({ name: "cafe" }));
    expect(hashFilters({ e: "😀" })).toMatch(/^[0-9a-f]{16}$/);
    expect(hashFilters({})).toMatch(/^[0-9a-f]{16}$/);
  });
});
