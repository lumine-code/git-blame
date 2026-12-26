const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("git-blame with no grammar", () => {
  let editor, main;
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
    main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    editor = await lumine.workspace.open();
  });
  afterEach(() => editor?.destroy());

  it("does not start blame and frees observers and render work when None is selected", async (t) => {
    const grammar = lumine.grammars.grammarForScopeName("text.plain");
    editor.setGrammar(grammar);
    const gutter = main.gutterForEditor(editor);
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(gutter.destroyed, true);
    assert.equal(gutter.subscriptions.disposed, true);
    assert.equal(main.gutters.has(editor), false);
    t.mock.method(main, "gutterForEditor");
    await main.toggle({ target: editor.getElement() });
    assert.equal(main.gutterForEditor.mock.callCount(), 0);
    assert.equal(main.canToggle({ target: editor.getElement() }), false);
    editor.setGrammar(grammar);
    assert.notEqual(main.gutterForEditor(editor), gutter);
  });
});
