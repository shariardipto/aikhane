import { describe, expect, it } from "vitest";
import { bucketLabels, buckets, bucketStart, earnedShare, parseRange, percentile } from "./range.ts";

// 11 Nov 2026, 17:30 in Dhaka (11:30 UTC).
const NOW = new Date("2026-11-11T11:30:00Z");
const DHAKA_MIDNIGHT = new Date("2026-11-10T18:00:00Z").getTime(); // 11 Nov 00:00 in Dhaka

describe("parseRange", () => {
  it("today starts at Dhaka midnight and compares with yesterday up to the same time", () => {
    const r = parseRange({ range: "today" }, NOW);
    expect(r.from.getTime()).toBe(DHAKA_MIDNIGHT);
    expect(r.to.getTime()).toBe(NOW.getTime());
    expect(r.grain).toBe("hour");
    expect(r.previous!.from.getTime()).toBe(DHAKA_MIDNIGHT - 86_400_000);
    expect(r.previous!.to.getTime()).toBe(NOW.getTime() - 86_400_000);
  });

  it("yesterday is the whole previous Dhaka day", () => {
    const r = parseRange({ range: "yesterday" }, NOW);
    expect(r.from.getTime()).toBe(DHAKA_MIDNIGHT - 86_400_000);
    expect(r.to.getTime()).toBe(DHAKA_MIDNIGHT);
  });

  it("7 days are today and the 6 before it, by day, compared with the 7 before", () => {
    const r = parseRange({ range: "7d" }, NOW);
    expect(r.from.getTime()).toBe(DHAKA_MIDNIGHT - 6 * 86_400_000);
    expect(r.grain).toBe("day");
    expect(r.previous!.to.getTime()).toBe(r.from.getTime());
  });

  it("this month starts on the 1st in Dhaka", () => {
    expect(parseRange({ range: "month" }, NOW).from.toISOString()).toBe("2026-10-31T18:00:00.000Z");
  });

  it("custom ranges include the end date and stop at now; compare=0 turns comparison off", () => {
    const r = parseRange({ range: "custom", from: "2026-11-01", to: "2026-11-30", compare: "0" }, NOW);
    expect(r.from.toISOString()).toBe("2026-10-31T18:00:00.000Z");
    expect(r.to.getTime()).toBe(NOW.getTime());
    expect(r.previous).toBeNull();
  });
});

describe("buckets", () => {
  it("days are Dhaka days", () => {
    const r = parseRange({ range: "7d" }, NOW);
    const b = buckets(r.from, r.to, "day");
    expect(b).toHaveLength(7);
    expect(new Date(b[6]!).toISOString()).toBe("2026-11-10T18:00:00.000Z");
    expect(bucketLabels(b[6]!, "day").label).toBe("11 Nov");
  });

  it("weeks start on Saturday", () => {
    // 11 Nov 2026 is a Wednesday; its week started Saturday 7 Nov.
    expect(new Date(bucketStart(NOW.getTime(), "week")).toISOString()).toBe("2026-11-06T18:00:00.000Z");
  });

  it("hours are labelled in Dhaka time", () => {
    expect(bucketLabels(new Date("2026-11-11T11:00:00Z").getTime(), "hour").label).toBe("17:00");
  });
});

describe("percentile", () => {
  const edges = [250, 500, 1000, 2000] as const;
  it("interpolates inside the bucket", () => {
    expect(percentile([0, 10, 0, 0, 0], edges, 0.5)).toBe(375);
    expect(percentile([5, 5, 0, 0, 0], edges, 0.95)).toBe(475);
  });
  it("is null with no data", () => {
    expect(percentile([0, 0, 0, 0, 0], edges, 0.5)).toBeNull();
  });
});

describe("earnedShare", () => {
  const start = new Date("2026-11-01T00:00:00Z");
  const end = new Date("2026-12-01T00:00:00Z");
  it("spreads a pass's price over its days", () => {
    expect(earnedShare(3000, start, end, new Date("2026-11-01T00:00:00Z"), new Date("2026-11-11T00:00:00Z"))).toBe(1000);
  });
  it("counts nothing outside the pass", () => {
    expect(earnedShare(3000, start, end, new Date("2026-12-05T00:00:00Z"), new Date("2026-12-10T00:00:00Z"))).toBe(0);
  });
  it("a pass bought at the end of a month mostly counts in the next", () => {
    const s = new Date("2026-10-28T00:00:00Z");
    const e = new Date("2026-11-27T00:00:00Z");
    expect(Math.round(earnedShare(2499, s, e, new Date("2026-10-01T00:00:00Z"), new Date("2026-11-01T00:00:00Z")))).toBe(333);
  });
});
