const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const packageRoot = path.join(__dirname, "../..");

describe("git-blame menu commands in captured presentation contexts", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, first, second, firstPane, notebook, captured;

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      if (!(typeof lumine.shell[method]?.mock?.callCount === "function"))
        t.mock.method(lumine.shell, method, async () => {});
    if (!(typeof lumine.application.openWindow?.mock?.callCount === "function"))
      t.mock.method(lumine.application, "openWindow", async () => {});
    globalThis.attachToDOM(lumine.workspace.getElement());
    first = await lumine.workspace.open();
    firstPane = lumine.workspace.paneForItem(first);
    second = lumine.workspace.buildTextEditor();
    main = (await lumine.packages.activatePackage(packageRoot)).mainModule;
    captured = t.mock.fn();
    t.mock.method(first, "getPath", () => "/project/first.js");
    t.mock.method(second, "getPath", () => "/project/second.js");
    const getForPathResult = {
      getWorkingDirectory: () => "/project",
      isDestroyed: () => false,
    };
    t.mock.method(lumine.repositories, "getForPath", () => getForPathResult);
    t.mock.method(main, "gutterForEditor", (editor) => ({ toggle: () => captured(editor) }));
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("git-blame");
    lumine.repositories.getForPath.mock.restore();
    await lumine.workspace.discardEditorWindows();
    if (notebook) await lumine.workspace.paneForItem(notebook)?.destroyItem(notebook);
    first?.destroy();
    second?.destroy();
    main = first = second = firstPane = notebook = captured = null;
  });

  it("keeps the invoking window document when the global active editor is elsewhere", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    firstPane.activate();
    firstPane.activateItem(first);
    const button = extra.getDocument().createElement("button");
    extra.getElement().appendChild(button);
    assert.equal(lumine.workspace.getActiveTextEditor(), first);

    await lumine.commands.dispatch(button, "git-blame:toggle");

    assert.deepEqual(
      captured.mock.calls.map((call) => call.arguments),
      [[second]],
    );
  });

  it("uses a captured notebook cell from a non-editor command target", async () => {
    const element = document.createElement("div");
    const button = document.createElement("button");
    element.appendChild(button);
    notebook = {
      element,
      getTitle: () => "Command Context Notebook",
      getActiveEmbeddedTextEditor: () => second,
    };
    const pane = firstPane.splitRight();
    pane.activateItem(notebook, { activatePane: true });
    firstPane.activate();
    firstPane.activateItem(first);
    const context = lumine.workspace.resolveCommandContext(button);
    assert.equal(context.editor, undefined);
    assert.equal(context.embeddedEditor, second);
    assert.equal(lumine.workspace.getActiveTextEditor(), first);

    await lumine.commands.dispatch(button, "git-blame:toggle");

    assert.deepEqual(
      captured.mock.calls.map((call) => call.arguments),
      [[second]],
    );
  });

  it("does not select a shared main editor when the invoking presentation has no document", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    firstPane.activate();
    firstPane.activateItem(first);
    const button = extra.getDocument().createElement("button");
    extra.getElement().appendChild(button);
    assert.equal(lumine.workspace.getActiveTextEditor(), first);

    await lumine.commands.dispatch(button, "git-blame:toggle");

    assert.equal(captured.mock.callCount(), 0);
  });
});
