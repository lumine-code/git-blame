"use strict";

// Runs remain in buffer order through every edit. Only the visible ones need
// editor markers. A row insertion shifts whole pages with one addition each.
const PAGE_SIZE = 256;

class BlameIndex {
  constructor() {
    this.blocks = [];
    this.pages = [];
    this.pending = null;
  }

  append(lines, from, to, buffer) {
    const lastRow = buffer.getLastRow();
    for (let i = from; i < to; i++) {
      const current = lines[i];
      const row = current.line - 1;
      if (row < 0 || row > lastRow) continue;
      this.pending ??= current;
      const next = lines[i + 1];
      if (row < lastRow && next?.sha === current.sha && next?.line === current.line + 1) continue;
      const index = this.blocks.length;
      if (index % PAGE_SIZE === 0) this.pages.push({ shift: 0 });
      this.blocks.push({
        line: this.pending,
        shade: index % 2 === 0 ? "even" : "odd",
        page: this.pages.at(-1),
        startRow: this.pending.line - 1,
        startColumn: 0,
        endRow: row,
        endColumn: buffer.lineLengthForRow(row),
        marker: null,
        item: null,
      });
      this.pending = null;
    }
  }

  rangeFor(block) {
    const shift = block.page.shift;
    return [
      [block.startRow + shift, block.startColumn],
      [block.endRow + shift, block.endColumn],
    ];
  }

  // First run ending on or after the requested row, including a long block
  // whose label must already be sticky in the first frame after a jump.
  firstAt(row) {
    let low = 0,
      high = this.blocks.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const block = this.blocks[mid];
      if (block.endRow + block.page.shift < row) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  collect(first, last, wanted) {
    for (let i = this.firstAt(first); i < this.blocks.length; i++) {
      const block = this.blocks[i];
      const row = block.startRow + block.page.shift;
      if (row > last) break;
      // A deletion can collapse thousands of runs onto the same row. The
      // last one covers the others. Skip the covered labels in one search.
      const next = this.blocks[i + 1];
      if (next && next.startRow + next.page.shift === row) {
        let low = i + 1,
          high = this.blocks.length;
        while (low + 1 < high) {
          const mid = Math.floor((low + high) / 2);
          const candidate = this.blocks[mid];
          if (candidate.startRow + candidate.page.shift === row) low = mid;
          else high = mid;
        }
        i = low;
      }
      wanted.add(this.blocks[i]);
    }
  }

  // Follow the editor's non-exclusive, never-invalidated ranges. At the
  // insertion point the left boundary stays and the right boundary expands.
  splice({ oldRange: { start, end }, newRange }) {
    const next = newRange.end;
    const delta = next.row - end.row;
    let i = this.firstAt(start.row);
    for (; i < this.blocks.length; i++) {
      const block = this.blocks[i];
      const shift = block.page.shift;
      const left = block.startRow + shift;
      if (left > end.row) break;
      const right = block.endRow + shift;
      if (left > start.row || (left === start.row && block.startColumn > start.column)) {
        block.startRow = next.row - shift;
        block.startColumn =
          next.column + (left === end.row ? Math.max(0, block.startColumn - end.column) : 0);
      }
      if (
        right > start.row ||
        block.endColumn > start.column ||
        (right === end.row && block.endColumn === end.column)
      ) {
        if (right > end.row) {
          block.endRow += delta;
        } else {
          block.endRow = next.row - shift;
          block.endColumn =
            next.column + (right === end.row ? Math.max(0, block.endColumn - end.column) : 0);
        }
      }
    }
    if (!delta) return;
    // Finish the one partially affected page before shifting the suffix.
    for (; i < this.blocks.length && i % PAGE_SIZE; i++) {
      this.blocks[i].startRow += delta;
      this.blocks[i].endRow += delta;
    }
    for (let page = Math.ceil(i / PAGE_SIZE); page < this.pages.length; page++)
      this.pages[page].shift += delta;
  }
}

module.exports = BlameIndex;
