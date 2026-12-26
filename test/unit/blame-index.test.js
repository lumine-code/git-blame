"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const BlameIndex = require("../../lib/blame-index");

function build(lines, count) {
  const index = new BlameIndex();
  const buffer = {
    getLastRow: () => count - 1,
    lineLengthForRow: (row) => row % 12,
  };
  for (let i = 0; i < lines.length; i += 3)
    index.append(lines, i, Math.min(i + 3, lines.length), buffer);
  return index;
}

test("contiguous runs span batches, skip missing rows and retain their original shade", () => {
  const lines = [1, 2, 3, 4, 5, 7, 8, 9, 10, 15].map((line) => ({
    line,
    sha: line < 8 ? "a" : "b",
  }));
  const index = build(lines, 9);
  assert.deepEqual(
    index.blocks.map((block) => [block.line.line, block.shade, index.rangeFor(block)]),
    [
      [
        1,
        "even",
        [
          [0, 0],
          [4, 4],
        ],
      ],
      [
        7,
        "odd",
        [
          [6, 0],
          [6, 6],
        ],
      ],
      [
        8,
        "even",
        [
          [7, 0],
          [8, 8],
        ],
      ],
    ],
  );
  const visible = new Set();
  index.collect(5, 5, visible);
  assert.equal(visible.size, 0);
  index.collect(2, 3, visible);
  index.collect(4, 4, visible);
  assert.deepEqual([...visible], [index.blocks[0]]);
});

test("a large deletion keeps one label for the surviving line at a collapsed boundary", () => {
  const lines = Array.from({ length: 4096 }, (_, i) => ({ line: i + 1, sha: String(i % 2) }));
  const index = build(lines, lines.length);
  index.splice({
    oldRange: { start: { row: 1, column: 0 }, end: { row: 4094, column: 0 } },
    newRange: { end: { row: 1, column: 0 } },
  });
  const visible = new Set();
  index.collect(0, 2, visible);
  assert.deepEqual(
    [...visible].map((block) => block.line.line),
    [1, 4095, 4096],
  );
  assert.deepEqual(index.rangeFor(index.blocks[4094]), [
    [1, 0],
    [1, 4094 % 12],
  ]);
});
