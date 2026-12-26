"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { TextBuffer } = require("lumine");
const BlameIndex = require("../../lib/blame-index");

test("offscreen blame follows the editor's range behavior through edits, undo and redo", (t) => {
  const rows = Array.from({ length: 812 }, (_, i) => (i % 11 ? "row " + i + " 🎯" : ""));
  const buffer = new TextBuffer(rows.join("\r\n"));
  t.after(() => buffer.destroy());
  const lines = rows.map((_, i) => ({ line: i + 1, sha: String(i % 2) }));
  const index = new BlameIndex();
  index.append(lines, 0, lines.length, buffer);
  const reference = buffer.addMarkerLayer();
  const markers = rows.map((line, i) =>
    reference.markRange(
      [
        [i, 0],
        [i, line.length],
      ],
      { invalidate: "never" },
    ),
  );
  const observe = buffer.onDidApplyChanges(({ changes }) => {
    for (const change of changes) index.splice(change);
  });
  t.after(() => observe.dispose());
  function check() {
    for (let i = 0; i < markers.length; i++) {
      assert.deepEqual(
        index.rangeFor(index.blocks[i]),
        markers[i].getRange().serialize(),
        "block " + i,
      );
    }
  }

  check();
  buffer.transact(() => {
    buffer.insert([0, 0], "inserted\n");
    buffer.insert([256, 1], "more\r\ntext");
    buffer.setTextInRange(
      [
        [507, 2],
        [520, 3],
      ],
      "combined\n",
    );
    buffer.insert([800, 0], "x");
  });
  check();
  buffer.delete([
    [50, 0],
    [700, 0],
  ]);
  check();
  for (const action of ["undo", "undo", "redo", "redo"]) {
    buffer[action]();
    check();
  }
});
