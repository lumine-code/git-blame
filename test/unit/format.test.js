const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  colourForAuthor,
  formatAuthor,
  formatDate,
  isUncommitted,
  shortHash,
} = require("../../lib/format");

describe("format", () => {
  describe("isUncommitted", () => {
    it("recognises the all-zero sha git uses for an uncommitted line", () => {
      assert.equal(isUncommitted("0".repeat(40)), true);
      assert.equal(isUncommitted("0"), true);
    });

    it("rejects a real sha and anything that is not a string", () => {
      assert.equal(isUncommitted("a0".repeat(20)), false);
      assert.equal(isUncommitted(null), false);
      assert.equal(isUncommitted(undefined), false);
    });
  });

  describe("shortHash", () => {
    it("abbreviates to seven characters", () => {
      assert.equal(shortHash("0123456789abcdef"), "0123456");
    });

    it("survives a missing sha", () => {
      assert.equal(shortHash(null), "");
    });
  });

  describe("formatDate", () => {
    const date = new Date(2026, 7, 11, 13, 30, 0);

    it("writes an ISO date in the local timezone", () => {
      // Deliberately not `toISOString`, which would shift the day for anyone
      // east or west of Greenwich.
      assert.equal(formatDate(date, "iso"), "2026-08-11");
    });

    it("pads single-digit months and days", () => {
      assert.equal(formatDate(new Date(2026, 0, 2), "iso"), "2026-01-02");
    });

    it("writes short and long forms without throwing", () => {
      assert.ok(formatDate(date, "short").length > 0);
      assert.ok(formatDate(date, "long").length > 0);
    });

    it("writes relative dates against a supplied now", () => {
      const now = new Date(2026, 7, 14, 13, 30, 0);
      assert.equal(formatDate(date, "relative", now), "3 days ago");
    });

    it("counts relative units towards zero rather than away from it", () => {
      // 40 hours falls in the one-day bucket, not the two-day one. `Intl`
      // names that bucket "yesterday" under `numeric: "auto"`.
      const now = new Date(2026, 7, 13, 5, 30, 0);
      assert.equal(formatDate(date, "relative", now), "yesterday");
    });

    it("names the nearest bucket rather than a bare count where it can", () => {
      const now = new Date(2026, 7, 11, 13, 30, 30);
      assert.equal(formatDate(date, "relative", now), "now");
    });

    it("returns an empty string for a missing or invalid date", () => {
      assert.equal(formatDate(null, "iso"), "");
      assert.equal(formatDate(new Date("nonsense"), "iso"), "");
    });
  });

  describe("formatAuthor", () => {
    it("returns the whole name by default", () => {
      assert.equal(formatAuthor("Ada Lovelace"), "Ada Lovelace");
    });

    it("returns just the first or last word on request", () => {
      assert.equal(formatAuthor("Ada Lovelace", "first"), "Ada");
      assert.equal(formatAuthor("Ada Lovelace", "last"), "Lovelace");
    });

    it("copes with a single-word name", () => {
      assert.equal(formatAuthor("Ada", "first"), "Ada");
      assert.equal(formatAuthor("Ada", "last"), "Ada");
    });

    it("collapses stray whitespace rather than yielding an empty word", () => {
      assert.equal(formatAuthor("  Ada   Byron  Lovelace ", "last"), "Lovelace");
      assert.equal(formatAuthor("  Ada   Byron  Lovelace ", "full"), "Ada Byron Lovelace");
    });

    it("returns an empty string for a missing name", () => {
      assert.equal(formatAuthor(null), "");
      assert.equal(formatAuthor("   "), "");
    });
  });

  describe("colourForAuthor", () => {
    it("returns a stable seven-character hex colour", () => {
      const colour = colourForAuthor("Ada Lovelace");
      assert.match(colour, /^#[0-9a-f]{6}$/);
      assert.equal(colourForAuthor("Ada Lovelace"), colour);
    });

    it("gives different authors different colours", () => {
      assert.notEqual(colourForAuthor("Ada Lovelace"), colourForAuthor("Grace Hopper"));
    });

    it("pads a component that needs it, rather than emitting a short colour", () => {
      // The upstream `substr(-2)` trick was right, but only by accident; this
      // pins the invariant for every name we can reach.
      for (const name of ["a", "b", "c", "zz", "Ada", "Grace Hopper", ""]) {
        assert.match(colourForAuthor(name), /^#[0-9a-f]{6}$/);
      }
    });
  });
});
