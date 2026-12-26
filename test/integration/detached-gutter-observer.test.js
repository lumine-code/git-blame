const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Git Blame gutter measurements across windows", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let gutter;

  afterEach(async () => {
    gutter?.destroy();
    await lumine.workspace.discardEditorWindows();
  });

  it("releases its label observer and observes labels in the destination window", async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const editor = await lumine.workspace.open();
    editor.setText("line\n");
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    lumine.packages.loadPackage("git-blame");
    const observeForPathResult = { dispose() {} };
    t.mock.method(lumine.repositories, "observeForPath", () => observeForPathResult);
    const { BlameGutter } = require("../../lib/blame-gutter");
    gutter = new BlameGutter(editor);
    const schedule = t.mock.method(gutter.labelFrame, "schedule");
    const source = t.mock.method(window, "ResizeObserver");
    gutter.draw(
      [{ line: 1, sha: "a".repeat(40), author: { name: "Ada", date: new Date() } }],
      null,
      "https://github.com/example/example.git",
    );
    const observer = source.mock.calls.at(-1).result;
    assert.equal(schedule.mock.calls.at(-1).arguments[0], window);
    const disconnect = t.mock.method(observer, "disconnect");
    await lumine.workspace.movePaneItem(editor, {
      targetPane: extra.getEditorContainer().getActivePane(),
    });
    assert.ok(disconnect.mock.callCount() > 0);
    assert.equal(schedule.mock.calls.at(-1).arguments[0], extra.getDOMWindow());
    gutter.scheduleLabelUpdate();
    assert.equal(gutter.labelFrame.pending, true);
    gutter.clear();
    assert.equal(gutter.labelFrame.pending, false);
  });
});
