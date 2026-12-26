const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Git Blame full scan lifecycle regressions", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let directory, temporaryRoot, editor, main, repository, file;
  beforeEach(async (t) => {
    // These tests render real editor/tooltips and run Git, but never launch an
    // external program. Install every shell boundary before package activation.
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(
        lumine.shell,
        name,
        globalThis.mockResult.resolve(name === "openApplication" ? 7 : ""),
      );
    temporaryRoot = fs.realpathSync.native(os.tmpdir());
    directory = fs.realpathSync.native(
      fs.mkdtempSync(path.join(temporaryRoot, "blame-lifecycle-")),
    );
    file = path.join(directory, "saved.js");
    fs.writeFileSync(file, "one\ntwo\n");
    repository = await lumine.repositories.initialize(directory, { initialBranch: "main" });
    const operations = repository.getOperations();
    await operations.setConfig("user.name", "Blame Lifecycle");
    await operations.setConfig("user.email", "blame@lumine.invalid");
    await operations.stageFiles(["saved.js"]);
    await operations.commit("Initial lifecycle commit");
    editor = await lumine.workspace.open(file);
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("git-blame")).mainModule;
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("git-blame");
    lumine.repositories.setActiveRepository(null);
    editor.destroy();
    await lumine.repositories.forget(repository);
    await lumine.fileWatchClient.settlePendingTeardown();
    const relative = path.relative(temporaryRoot, directory);
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`))
      throw Error("Blame fixture escaped its root");
    await fs.promises.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  });
  it("releases the exact editor-close registration from the package owner", () => {
    const before = new Set(main.subscriptions.disposables);
    const gutter = main.gutterForEditor(editor);
    const registration = [...main.subscriptions.disposables].find((item) => !before.has(item));
    assert.ok(registration);
    editor.destroy();
    assert.equal(main.gutters.has(editor), false);
    assert.equal(gutter.destroyed, true);
    assert.equal(main.subscriptions.disposables.has(registration), false);
    assert.equal(registration.disposed, true);
  });

  it("resumes a requested gutter before an obsolete None-era request settles", async (t) => {
    const grammar = editor.getGrammar();
    const gutter = main.gutterForEditor(editor);
    let release;
    const original = repository.getBlame.bind(repository);
    t.mock.method(repository, "getBlame", (...args) => {
      if (release) return original(...args);
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    t.mock.method(gutter, "draw");
    const pending = gutter.setVisible(true);
    await conditionPromise(() => repository.getBlame.mock.callCount() > 0);
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(gutter.renderAbortController, null);
    assert.equal(gutter.destroyed, true);
    editor.setGrammar(grammar);
    const resumed = main.gutters.get(editor);
    assert.ok(resumed);
    assert.notEqual(resumed, gutter);
    await conditionPromise(() => resumed.isVisible());
    assert.ok(resumed.markerLayer.getMarkerCount() > 0);
    release({ lines: [] });
    assert.equal(await pending, false);
    assert.equal(gutter.draw.mock.callCount(), 0);
    assert.equal(gutter.markerLayer, null);
    assert.equal(main.gutters.get(editor), resumed);
    assert.equal(editor.gutterWithName("git-blame").isVisible(), true);
  });

  it("restores only visible per-view gutters when a shared buffer regains its grammar", async () => {
    const grammar = editor.getGrammar();
    const second = lumine.workspace.buildTextEditor({ buffer: editor.getBuffer() });
    try {
      const visible = main.gutterForEditor(editor);
      const hidden = main.gutterForEditor(second);
      assert.equal(await visible.setVisible(true), true);
      second.setGrammar(lumine.grammars.nullGrammar);
      assert.equal(visible.destroyed, true);
      assert.equal(hidden.destroyed, true);
      assert.equal(main.gutters.size, 0);
      second.setGrammar(grammar);
      const resumed = main.gutters.get(editor);
      await conditionPromise(() => resumed?.isVisible());
      assert.equal(main.gutters.has(second), false);
      await resumed.setVisible(false);
      editor.setGrammar(lumine.grammars.nullGrammar);
      editor.setGrammar(grammar);
      assert.equal(main.gutters.size, 0);
    } finally {
      second.destroy();
    }
  });
  it("refreshes external saved-file reloads after startup settles and keeps hidden gutters inert", async (t) => {
    const owner = await lumine.repositories.resolveForPath(file);
    const originalHead = (await owner.ensureStatusSnapshot()).head.oid;
    const gutter = main.gutterForEditor(editor);
    assert.equal(await gutter.setVisible(true), true);
    // The initial draw must show committed lines. Only the external reload
    // can produce a new, uncommitted block on this unchanged HEAD.
    const hasUncommittedLine = () =>
      gutter.blocks.some((block) => /^0+$/.test(block.item.dataset.sha));
    assert.equal(hasUncommittedLine(), false);
    assert.equal(gutter.repository, owner);
    const getBlame = t.mock.method(owner, "getBlame");
    fs.writeFileSync(file, "changed\ntwo\n");
    await editor.getBuffer().reload();
    await globalThis.conditionPromise(hasUncommittedLine, "blame for the reloaded line");
    assert.ok(getBlame.mock.callCount() > 0);
    assert.equal(owner.getStatusSnapshot().head.oid, originalHead);
    await gutter.setVisible(false);
    getBlame.mock.resetCalls();
    const render = t.mock.method(gutter, "render");
    const refresh = t.mock.method(gutter, "refresh");
    fs.writeFileSync(file, "hidden\ntwo\n");
    await editor.getBuffer().reload();
    assert.ok(refresh.mock.callCount() > 0);
    assert.equal(render.mock.callCount(), 0);
    assert.equal(getBlame.mock.callCount(), 0);
  });
  it("disposes actual tooltip registrations when their editor closes", async (t) => {
    const gutter = main.gutterForEditor(editor);
    assert.equal(await gutter.setVisible(true), true);
    const add = t.mock.method(lumine.tooltips, "add");
    gutter.onMouseOver({ target: gutter.blocks[0].item, relatedTarget: null });
    const tooltip = add.mock.calls.at(-1).result;
    assert.ok(tooltip);
    editor.destroy();
    assert.equal(tooltip.disposed, true);
    assert.equal(gutter.tooltips.size, 0);
  });
});
