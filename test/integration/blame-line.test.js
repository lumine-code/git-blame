const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createBlameLine } = require("../../lib/blame-line");

describe("blame-line", () => {
  const line = {
    line: 1,
    originalLine: 1,
    sha: "abcdef1234567890abcdef1234567890abcdef12",
    author: { name: "Ada Lovelace", email: "ada@example.com", date: new Date(2026, 7, 11) },
    summary: "Teach the engine to weave",
  };

  it("renders the hash, date and author", () => {
    const element = createBlameLine(line, { dateStyle: "iso" });
    assert.equal(element.querySelector(".git-blame-hash").textContent, "abcdef1");
    assert.equal(element.querySelector(".git-blame-date").textContent, "2026-08-11");
    assert.equal(element.querySelector(".git-blame-author").textContent, "Ada Lovelace");
  });

  it("omits the hash when asked to", () => {
    const element = createBlameLine(line, { showHash: false });
    assert.equal(element.querySelector(".git-blame-hash"), null);
  });

  it("shortens the author on request", () => {
    const element = createBlameLine(line, { authorStyle: "first" });
    assert.equal(element.querySelector(".git-blame-author").textContent, "Ada");
  });

  it("carries the sha, url and summary as data rather than as listeners", () => {
    const element = createBlameLine(line, { url: "https://example.com/c/abc" });
    assert.equal(element.dataset.sha, line.sha);
    assert.equal(element.dataset.url, "https://example.com/c/abc");
    assert.equal(element.dataset.summary, "Teach the engine to weave");
  });

  it("omits the url when there is nowhere to link", () => {
    const element = createBlameLine(line, { url: null });
    assert.equal(element.dataset.url, undefined);
  });

  it("applies the shade it is given", () => {
    assert.ok(createBlameLine(line, { shade: "odd" }).classList.contains("git-blame-odd"));
    assert.ok(createBlameLine(line, { shade: "even" }).classList.contains("git-blame-even"));
  });

  it("sets an author colour only when colouring is on", () => {
    const plain = createBlameLine(line, { colourAuthors: false });
    assert.equal(plain.style.getPropertyValue("--git-blame-author-colour"), "");

    const coloured = createBlameLine(line, { colourAuthors: true });
    assert.ok(coloured.classList.contains("git-blame-coloured"));
    assert.match(coloured.style.getPropertyValue("--git-blame-author-colour"), /^#[0-9a-f]{6}$/);
  });

  it("carries a resize handle on every row", () => {
    assert.notEqual(createBlameLine(line, {}).querySelector(".git-blame-resize"), null);
  });

  describe("an uncommitted line", () => {
    const pending = { ...line, sha: "0".repeat(40) };

    it("says so instead of rendering a blank row", () => {
      // Upstream skipped these entirely, leaving a hole in the gutter opposite
      // every line you had just written.
      const element = createBlameLine(pending, {});
      assert.ok(element.classList.contains("git-blame-uncommitted"));
      assert.equal(element.querySelector(".git-blame-pending").textContent, "Not committed yet");
    });

    it("carries no hash, date, author or link", () => {
      const element = createBlameLine(pending, { url: "https://example.com/c/000" });
      assert.equal(element.querySelector(".git-blame-hash"), null);
      assert.equal(element.querySelector(".git-blame-date"), null);
      assert.equal(element.querySelector(".git-blame-author"), null);
      assert.equal(element.dataset.url, undefined);
    });
  });
});
