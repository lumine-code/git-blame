const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { Disposable, Emitter } = require("lumine");
const { GUTTER_NAME } = require("../../lib/blame-gutter");

describe("git-blame", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor, editorElement, workspaceElement, main, repository;

  const SHA_ONE = "1".repeat(40);
  const SHA_TWO = "2".repeat(40);
  const UNCOMMITTED = "0".repeat(40);

  function blameLine(row, sha, name) {
    return {
      line: row,
      originalLine: row,
      sha,
      author: { name, email: `${name}@example.com`, date: new Date(2026, 7, 11) },
      summary: `Summary for ${sha.slice(0, 4)}`,
    };
  }

  const BLAME = [
    blameLine(1, SHA_ONE, "Ada Lovelace"),
    blameLine(2, SHA_ONE, "Ada Lovelace"),
    blameLine(3, SHA_TWO, "Grace Hopper"),
    blameLine(4, UNCOMMITTED, "Not Committed Yet"),
  ];

  function fakeRepository(
    t,
    { lines = BLAME, origin = "git@github.com:owner/repo.git", config = null } = {},
  ) {
    const emitter = new Emitter();
    let headOid = SHA_ONE;
    let destroyed = false;
    return {
      ensureRefsSnapshot: t.mock.fn(() => Promise.resolve(undefined)),
      getBlame: t.mock.fn(globalThis.mockResult.resolve({ revision: null, lines })),
      getConfigValueAsync: t.mock.fn(globalThis.mockResult.resolve(config)),
      getOriginURL: () => origin,
      getWorkingDirectory: () => path.resolve("repo"),
      getStatusSnapshot: () => ({ head: { oid: headOid } }),
      onDidChangeStatusSnapshot: (callback) => emitter.on("did-change-status", callback),
      onDidDestroy: (callback) => emitter.on("did-destroy", callback),
      isDestroyed: () => destroyed,
      destroy() {
        destroyed = true;
        emitter.emit("did-destroy");
      },
      changeHead: (oid) => {
        headOid = oid;
        emitter.emit("did-change-status");
      },
    };
  }

  function gutter() {
    return editor.gutterWithName(GUTTER_NAME);
  }

  function blameElements() {
    return Array.from(editorElement.querySelectorAll(".git-blame-line"));
  }

  function blameDecorations() {
    return editor.getDecorations({ type: "gutter", gutterName: GUTTER_NAME });
  }

  async function settleDisplay() {
    await flushMicrotasks();
    editorElement.getComponent().updateSync();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    editorElement.getComponent().updateSync();
  }

  beforeEach(async (t) => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);

    editor = await lumine.workspace.open();
    editor.setText("one\ntwo\nthree\nfour\n");
    editorElement = lumine.views.getView(editor);

    // Hermetic: the path is never touched on disk, only handed to the stubbed
    // registry and the stubbed blame call.
    const getPathResult = path.join("repo", "file.js");
    t.mock.method(editor, "getPath", () => getPathResult);
    repository = fakeRepository(t);
    t.mock.method(lumine.repositories, "retain", () => new Disposable());
    const getForPathResult = repository;
    t.mock.method(lumine.repositories, "getForPath", () => getForPathResult);
    t.mock.method(lumine.repositories, "resolveForPath", async () =>
      lumine.repositories.getForPath(editor.getPath()),
    );

    // The package is lazily activated by its command, so `activatePackage`
    // alone never resolves; the dispatch below is what triggers it, and it is
    // then replayed into the real handler.
    const activation = lumine.packages.activatePackage("git-blame");
    lumine.commands.dispatch(workspaceElement, "git-blame:toggle");
    main = (await activation).mainModule;

    // Undo that replayed toggle so every spec starts from a hidden gutter.
    await flushMicrotasks();
    await main.gutterForEditor(editor).setVisible(false);
  });

  describe("activation", () => {
    it("activates on its command and registers it at the workspace", () => {
      assert.equal(lumine.packages.isPackageActive("git-blame"), true);
      const commands = lumine.commands
        .findCommands({ target: workspaceElement })
        .map((command) => command.name);
      assert.ok(commands.includes("git-blame:toggle"));
    });
  });

  describe("showing the gutter", () => {
    it("adds a visible gutter with one label per consecutive commit block", async () => {
      await main.gutterForEditor(editor).toggle();

      assert.ok(gutter());
      assert.equal(gutter().isVisible(), true);
      assert.equal(blameElements().length, 3);
      assert.equal(blameElements()[0].querySelectorAll(".git-blame-label").length, 1);
      assert.equal(blameElements()[0].querySelectorAll(".git-blame-author").length, 1);
    });

    it("reads blame through the repository rather than spawning git", async () => {
      await main.gutterForEditor(editor).toggle();

      assert.ok(repository.getBlame.mock.callCount() > 0);
      assert.equal(repository.getBlame.mock.calls.at(-1).arguments[0], editor.getPath());
    });

    it("loads the refs snapshot before reading the origin url", async () => {
      // `getOriginURL` reads the refs snapshot and returns null until it loads.
      await main.gutterForEditor(editor).toggle();
      assert.ok(repository.ensureRefsSnapshot.mock.callCount() > 0);
    });

    it("reads just the remote URL when the repository supports that operation", async (t) => {
      repository.readRemotes = t.mock.fn(
        globalThis.mockResult.resolve([
          { name: "upstream", fetchUrl: "git@github.com:upstream/repo.git" },
          { name: "origin", fetchUrl: "git@github.com:effective/repo.git" },
        ]),
      );
      repository.ensureRefsSnapshot.mock.resetCalls();
      await main.gutterForEditor(editor).toggle();
      assert.equal(repository.readRemotes.mock.callCount(), 1);
      assert.equal(repository.ensureRefsSnapshot.mock.callCount(), 0);
      assert.equal(
        blameElements()[0].dataset.url,
        `https://github.com/effective/repo/commit/${SHA_ONE}`,
      );
    });

    it("alternates the shade between consecutive commit blocks", async () => {
      await main.gutterForEditor(editor).toggle();

      const shades = blameElements().map((element) =>
        element.classList.contains("git-blame-odd") ? "odd" : "even",
      );
      assert.notEqual(shades[0], shades[1]);
      assert.equal(shades[0], shades[2]);
    });

    it("covers exactly the block's buffer rows", async () => {
      await main.gutterForEditor(editor).toggle();

      const ranges = blameDecorations().map((decoration) =>
        decoration.getMarker().getBufferRange().serialize(),
      );
      assert.deepEqual(ranges, [
        [
          [0, 0],
          [1, 3],
        ],
        [
          [2, 0],
          [2, 5],
        ],
        [
          [3, 0],
          [3, 4],
        ],
      ]);
    });

    it("starts a separate block when the same commit returns later", async () => {
      const mockResult = {
        revision: null,
        lines: [...BLAME, blameLine(5, SHA_ONE, "Ada Lovelace")],
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult);
      await main.gutterForEditor(editor).toggle();

      assert.deepEqual(
        blameElements().map((element) => element.dataset.sha),
        [SHA_ONE, SHA_TWO, UNCOMMITTED, SHA_ONE],
      );
      assert.deepEqual(blameDecorations()[3].getMarker().getBufferRange().serialize(), [
        [4, 0],
        [4, 0],
      ]);
    });

    it("does not join matching commits across a missing blame row", async () => {
      const mockResult2 = {
        revision: null,
        lines: [blameLine(1, SHA_ONE, "Ada"), blameLine(3, SHA_ONE, "Ada")],
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult2);
      await main.gutterForEditor(editor).toggle();

      assert.equal(blameElements().length, 2);
      assert.deepEqual(
        blameDecorations().map((decoration) => decoration.getMarker().getBufferRange().serialize()),
        [
          [
            [0, 0],
            [0, 3],
          ],
          [
            [2, 0],
            [2, 5],
          ],
        ],
      );
    });

    it("groups consecutive uncommitted rows under one label", async () => {
      const mockResult3 = {
        revision: null,
        lines: [
          ...BLAME.slice(0, 2),
          blameLine(3, UNCOMMITTED, "Not Committed Yet"),
          blameLine(4, UNCOMMITTED, "Not Committed Yet"),
        ],
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult3);
      await main.gutterForEditor(editor).toggle();

      assert.equal(blameElements().length, 2);
      assert.equal(editorElement.querySelectorAll(".git-blame-pending").length, 1);
      assert.deepEqual(blameDecorations()[1].getMarker().getBufferRange().serialize(), [
        [2, 0],
        [3, 4],
      ]);
    });

    it("marks a line that is not committed yet", async () => {
      await main.gutterForEditor(editor).toggle();

      const last = blameElements()[2];
      assert.ok(last.classList.contains("git-blame-uncommitted"));
      assert.ok(last.textContent.includes("Not committed yet"));
    });

    it("links each block to its commit on the host", async () => {
      await main.gutterForEditor(editor).toggle();

      assert.equal(
        blameElements()[0].dataset.url,
        `https://github.com/owner/repo/commit/${SHA_ONE}`,
      );
    });

    it("prefers the repository's own url template over the setting", async () => {
      lumine.config.set("git-blame.commitUrlTemplate", "https://setting/{revision}");
      repository.getConfigValueAsync.mock.mockImplementation(
        async () => "https://from-git-config/{revision}",
      );

      await main.gutterForEditor(editor).toggle();
      assert.equal(blameElements()[0].dataset.url, `https://from-git-config/${SHA_ONE}`);
    });

    it("passes the ignore-whitespace setting through to git", async () => {
      lumine.config.set("git-blame.ignoreWhitespace", true);
      await main.gutterForEditor(editor).toggle();

      assert.equal(repository.getBlame.mock.calls.at(-1).arguments[1].ignoreWhitespace, true);
    });

    it("skips a blamed line that is past the end of the buffer", async () => {
      const mockResult4 = {
        revision: null,
        lines: [...BLAME, blameLine(99, SHA_ONE, "Ada Lovelace")],
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult4);

      await main.gutterForEditor(editor).toggle();
      assert.equal(blameElements().length, 3);
    });
  });

  describe("hiding the gutter", () => {
    it("removes every decoration and hides the gutter", async () => {
      const blame = main.gutterForEditor(editor);
      await blame.toggle();
      assert.equal(blameElements().length, 3);

      await blame.toggle();
      assert.equal(blame.isVisible(), false);
      assert.equal(gutter().isVisible(), false);
      assert.equal(blameElements().length, 0);
    });

    it("cancels the initial blame read before the gutter becomes visible", async () => {
      let complete;
      const mockResult5 = new Promise((resolve) => {
        complete = resolve;
      });
      repository.getBlame.mock.mockImplementation(() => mockResult5);
      const blame = main.gutterForEditor(editor);
      const showing = blame.setVisible(true);
      await flushMicrotasks();
      assert.equal(blame.isVisible(), false);

      await blame.setVisible(false);
      complete({ revision: null, lines: BLAME });

      assert.equal(await showing, false);
      await settleDisplay();
      assert.equal(blame.isVisible(), false);
      assert.notEqual(gutter()?.isVisible(), true);
      assert.equal(blameDecorations().length, 0);
      assert.equal(blameElements().length, 0);
    });
  });

  describe("when it cannot blame", () => {
    it("warns and stays hidden for a file that has never been saved", async (t) => {
      t.mock.method(lumine.notifications, "addWarning", () => {});
      editor.getPath.mock.mockImplementation(() => null);

      const shown = await main.gutterForEditor(editor).toggle();
      assert.equal(shown, false);
      assert.ok(lumine.notifications.addWarning.mock.callCount() > 0);
      assert.equal(blameElements().length, 0);
    });

    it("warns and stays hidden for a file outside any repository", async (t) => {
      t.mock.method(lumine.notifications, "addWarning", () => {});
      lumine.repositories.getForPath.mock.mockImplementation(() => null);

      const shown = await main.gutterForEditor(editor).toggle();
      assert.equal(shown, false);
      assert.ok(lumine.notifications.addWarning.mock.callCount() > 0);
    });

    it("warns and stays hidden when git fails", async (t) => {
      t.mock.method(lumine.notifications, "addWarning", () => {});
      const error = new Error(String.raw`Cannot read C:\Projects\[demo]\_draft <unknown>`);
      const mockFailure = error;
      repository.getBlame.mock.mockImplementation(() => Promise.reject(mockFailure));

      const shown = await main.gutterForEditor(editor).toggle();
      assert.equal(shown, false);
      globalThis.assertCalledWith(lumine.notifications.addWarning, "Unable to show Git blame", {
        detail: `Path: ${editor.getPath()}\n\n${error.message}`,
      });
    });

    it("warns and stays hidden when the file has no history", async (t) => {
      t.mock.method(lumine.notifications, "addWarning", () => {});
      const mockResult6 = { revision: null, lines: [] };
      repository.getBlame.mock.mockImplementation(async () => mockResult6);

      const shown = await main.gutterForEditor(editor).toggle();
      assert.equal(shown, false);
      assert.ok(lumine.notifications.addWarning.mock.callCount() > 0);
    });

    it("says nothing at all when there is no editor to blame", (t) => {
      t.mock.method(lumine.notifications, "addWarning", () => {});
      t.mock.method(lumine.workspace, "getActiveEmbeddedTextEditor", () => null);
      t.mock.method(lumine.workspace, "getActiveTextEditor", () => null);

      assert.equal(main.toggle({}), undefined);
      assert.equal(lumine.notifications.addWarning.mock.callCount(), 0);
    });
  });

  describe("refreshing", () => {
    it("rechecks whitespace settings before publishing an initial read", async () => {
      const blame = main.gutterForEditor(editor);
      const initial = Promise.withResolvers();
      const started = Promise.withResolvers();
      repository.getBlame.mock.resetCalls();
      repository.getBlame.mock.mockImplementationOnce(() => {
        started.resolve();
        return initial.promise;
      });
      const showing = blame.setVisible(true);
      await started.promise;
      const next = !lumine.config.get("git-blame.ignoreWhitespace");
      lumine.config.set("git-blame.ignoreWhitespace", next);
      initial.resolve({ lines: [blameLine(1, SHA_TWO, "Obsolete")] });
      assert.equal(await showing, true);
      assert.equal(repository.getBlame.mock.callCount(), 2);
      assert.equal(repository.getBlame.mock.calls[1].arguments[1].ignoreWhitespace, next);
      assert.equal(blame.blocks[0].line.sha, SHA_ONE);
    });

    it("keeps the previous gutter live when an edit interrupts a large replacement", async (t) => {
      const blame = main.gutterForEditor(editor);
      editor.setText("row\n".repeat(6000));
      await blame.setVisible(true);
      const current = blame.blocks[0];
      const item = current.item;
      const replacement = Array.from({ length: 6000 }, (_, i) =>
        blameLine(i + 1, i % 2 ? SHA_ONE : SHA_TWO, "Replacement"),
      );
      repository.getBlame.mock.mockImplementation(async () => ({ lines: replacement }));
      const draw = t.mock.method(blame, "draw");
      const buffer = editor.getBuffer();
      const readLength = buffer.lineLengthForRow.bind(buffer);
      let edited = false;
      t.mock.method(buffer, "lineLengthForRow", (row) => {
        if (row === 1024 && !edited) {
          edited = true;
          buffer.insert([0, 0], "new\n");
        }
        return readLength(row);
      });
      assert.equal(await blame.render(repository), false);
      assert.ok(edited);
      assert.equal(draw.mock.callCount(), 0);
      assert.equal(blame.blocks[0], current);
      assert.equal(current.item, item);
      assert.equal(current.marker.getEndBufferPosition().row, 2);
    });

    it("does not replace moving markers with pre-edit rows from a delayed read", async (t) => {
      const blame = main.gutterForEditor(editor);
      await blame.setVisible(true);
      const marker = blame.blocks[0].marker;
      const pending = Promise.withResolvers();
      const mockResult7 = pending.promise;
      repository.getBlame.mock.mockImplementation(() => mockResult7);
      const draw = t.mock.method(blame, "draw");
      const rendering = blame.render(repository);
      editor.getBuffer().insert([0, 0], "inserted\n");
      pending.resolve({ lines: BLAME });
      assert.equal(await rendering, false);
      assert.equal(draw.mock.callCount(), 0);
      assert.equal(blame.blocks[0].marker, marker);
    });

    it("ignores an initial blame failure after a path changes away and back", async (t) => {
      const blame = main.gutterForEditor(editor);
      const pending = Promise.withResolvers();
      const mockResult8 = pending.promise;
      repository.getBlame.mock.mockImplementation(() => mockResult8);
      const warn = t.mock.method(blame, "warn", () => {});
      const showing = blame.setVisible(true);
      await flushMicrotasks();
      const buffer = editor.getBuffer();
      const previous = buffer.getPath();
      buffer.setPath(path.join(lumine.getConfigDirPath(), "moved.txt"));
      buffer.setPath(previous);
      pending.reject(new Error("obsolete"));
      assert.equal(await showing, false);
      assert.equal(warn.mock.callCount(), 0);
      assert.equal(blame.isVisible(), false);
    });

    it("updates presentation settings without replacing range markers or reading Git", async () => {
      const blame = main.gutterForEditor(editor);
      await blame.setVisible(true);
      const marker = blame.blocks[0].marker;
      const reads = repository.getBlame.mock.callCount();
      lumine.config.set("git-blame.showHash", false);
      lumine.config.set("git-blame.commitUrlTemplate", "https://example.test/{revision}");
      await settleDisplay();
      assert.equal(blame.blocks[0].marker, marker);
      assert.equal(blameElements()[0].querySelector(".git-blame-hash"), null);
      assert.equal(blameElements()[0].dataset.url, `https://example.test/${SHA_ONE}`);
      assert.equal(repository.getBlame.mock.callCount(), reads);
    });

    it("rebinds visible blame when the owning repository is replaced", async (t) => {
      const blame = main.gutterForEditor(editor);
      await blame.setVisible(true);
      const replacement = fakeRepository(t);
      const mockResult9 = replacement;
      lumine.repositories.getForPath.mock.mockImplementation(() => mockResult9);
      repository.destroy();
      await conditionPromise(
        () => blame.repository === replacement && replacement.getBlame.mock.callCount() > 0,
      );
      await settleDisplay();
      assert.equal(blame.isVisible(), true);
      assert.equal(blameElements().length, 3);
    });
    it("keeps the latest initial show's repository observer after an older show is cancelled", async (t) => {
      const blame = main.gutterForEditor(editor);
      let finishOlder;
      let calls = 0;
      const render = blame.render.bind(blame);
      t.mock.method(blame, "render", () => {
        if (++calls === 1) return new Promise((resolve) => (finishOlder = resolve));
        return render();
      });
      const draw = blame.draw.bind(blame);
      t.mock.method(blame, "draw", (...args) => {
        draw(...args);
        // Resume the older show after the new render has drawn, before the
        // newer setVisible continuation has marked the gutter as visible.
        finishOlder(false);
      });

      const older = blame.setVisible(true);
      const newer = blame.setVisible(true);

      assert.equal(await older, false);
      assert.equal(await newer, true);
      assert.equal(blame.repository, repository);
      assert.ok(blame.repositorySubscription);
    });

    it("cancels the refs request when an initial show is hidden", async (t) => {
      const blame = main.gutterForEditor(editor);
      repository.ensureRefsSnapshot.mock.mockImplementation(
        ({ signal }) =>
          new Promise((resolve, reject) =>
            signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }),
          ),
      );
      t.mock.method(lumine.notifications, "addWarning", () => {});

      const showing = blame.setVisible(true);
      await flushMicrotasks();
      const signal = repository.ensureRefsSnapshot.mock.calls.at(-1).arguments[0].signal;
      await blame.setVisible(false);

      assert.equal(await showing, false);
      assert.equal(signal.aborted, true);
      assert.equal(lumine.notifications.addWarning.mock.callCount(), 0);
    });

    it("cancels the commit URL config request when a pending show is hidden", async (t) => {
      const blame = main.gutterForEditor(editor);
      repository.getConfigValueAsync.mock.mockImplementation(
        (key, { signal }) =>
          new Promise((resolve, reject) =>
            signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }),
          ),
      );
      t.mock.method(lumine.notifications, "addWarning", () => {});

      const showing = blame.setVisible(true);
      await flushMicrotasks();
      const signal = repository.getConfigValueAsync.mock.calls.at(-1).arguments[1].signal;
      assert.equal(repository.getBlame.mock.calls.at(-1).arguments[1].signal, signal);
      await blame.setVisible(false);

      assert.equal(await showing, false);
      assert.equal(signal.aborted, true);
      assert.equal(lumine.notifications.addWarning.mock.callCount(), 0);
    });

    it("retries an initial blame when HEAD changes before it finishes", async () => {
      const blame = main.gutterForEditor(editor);
      let finish;
      repository.getBlame.mock.mockImplementation(
        () => new Promise((resolve) => (finish = resolve)),
      );
      const showing = blame.setVisible(true);
      await flushMicrotasks();
      repository.changeHead(SHA_TWO);
      const mockResult10 = { revision: null, lines: BLAME };
      repository.getBlame.mock.mockImplementation(async () => mockResult10);
      finish({ revision: null, lines: BLAME });

      assert.equal(await showing, true);
      assert.equal(repository.getBlame.mock.calls.at(-1).arguments[1].signal.aborted, false);
      assert.equal(blame.isVisible(), true);
    });

    it("refreshes after HEAD changes while skipping index-only status events", async () => {
      await main.gutterForEditor(editor).toggle();
      repository.getBlame.mock.resetCalls();

      repository.changeHead(SHA_ONE);
      await flushMicrotasks();
      assert.equal(repository.getBlame.mock.callCount(), 0);

      repository.changeHead(SHA_TWO);
      await flushMicrotasks();
      assert.equal(repository.getBlame.mock.callCount(), 1);
    });

    it("re-reads blame for the editor's new path", async () => {
      await main.gutterForEditor(editor).toggle();
      repository.getBlame.mock.resetCalls();
      const newPath = path.join("repo", "renamed.js");
      const mockResult11 = newPath;
      editor.getPath.mock.mockImplementation(() => mockResult11);
      editor.emitter.emit("did-change-path", newPath);
      await flushMicrotasks();

      assert.equal(repository.getBlame.mock.calls.at(-1).arguments[0], newPath);
    });

    it("cancels hidden blame requests and suppresses their late errors", async (t) => {
      const blame = main.gutterForEditor(editor);
      await blame.toggle();
      let rejectBlame;
      repository.getBlame.mock.mockImplementation(
        () => new Promise((resolve, reject) => (rejectBlame = reject)),
      );
      t.mock.method(lumine.notifications, "addWarning", () => {});
      const rendering = blame.render();
      await flushMicrotasks();
      const signal = repository.getBlame.mock.calls.at(-1).arguments[1].signal;

      await blame.setVisible(false);
      rejectBlame(new Error("late blame failure"));

      assert.equal(await rendering, false);
      assert.equal(signal.aborted, true);
      assert.equal(lumine.notifications.addWarning.mock.callCount(), 0);
      assert.equal(blameDecorations().length, 0);
    });

    it("re-reads blame when the file is saved", async () => {
      await main.gutterForEditor(editor).toggle();
      const before = repository.getBlame.mock.callCount();

      // `TextEditor#onDidSave` delegates to the buffer, so the buffer is what
      // has to emit for the subscription to fire.
      editor.getBuffer().emitter.emit("did-save", { path: editor.getPath() });
      await flushMicrotasks();

      assert.ok(repository.getBlame.mock.callCount() > before);
    });

    it("does not re-read blame while hidden", async () => {
      const before = repository.getBlame.mock.callCount();

      // `TextEditor#onDidSave` delegates to the buffer, so the buffer is what
      // has to emit for the subscription to fire.
      editor.getBuffer().emitter.emit("did-save", { path: editor.getPath() });
      await flushMicrotasks();

      assert.equal(repository.getBlame.mock.callCount(), before);
    });

    it("re-renders when a display setting changes", async () => {
      await main.gutterForEditor(editor).toggle();
      assert.notEqual(blameElements()[0].querySelector(".git-blame-hash"), null);

      lumine.config.set("git-blame.showHash", false);
      await flushMicrotasks();

      assert.equal(blameElements()[0].querySelector(".git-blame-hash"), null);
    });
  });

  describe("interacting with a block", () => {
    it("opens the commit when the empty part of its block is clicked", async (t) => {
      t.mock.method(lumine.shell, "openExternal", async () => {});
      await main.gutterForEditor(editor).toggle();

      blameElements()[0].click();
      globalThis.assertCalledWith(
        lumine.shell.openExternal,
        `https://github.com/owner/repo/commit/${SHA_ONE}`,
      );
    });

    it("reports a rejected commit URL without an unhandled promise", async (t) => {
      const error = new Error("unsupported URL");
      const openExternalFailure = error;
      t.mock.method(lumine.shell, "openExternal", () => Promise.reject(openExternalFailure));
      t.mock.method(lumine.notifications, "addWarning", () => {});
      await main.gutterForEditor(editor).toggle();

      blameElements()[0].click();
      await flushMicrotasks();

      globalThis.assertCalledWith(
        lumine.notifications.addWarning,
        "Unable to open the commit URL.",
        { detail: error.message, dismissable: true },
      );
    });

    it("copies the hash when there is nowhere to open", async (t) => {
      t.mock.method(lumine.shell, "openExternal", () => {});
      repository.getOriginURL = () => null;
      await main.gutterForEditor(editor).toggle();

      blameElements()[0].click();
      assert.equal(lumine.shell.openExternal.mock.callCount(), 0);
      assert.equal(lumine.clipboard.read(), SHA_ONE);
    });

    it("does nothing on an uncommitted block", async (t) => {
      t.mock.method(lumine.shell, "openExternal", () => {});
      await main.gutterForEditor(editor).toggle();

      blameElements()[2].click();
      assert.equal(lumine.shell.openExternal.mock.callCount(), 0);
    });

    it("anchors one tooltip to the visible label when any part of its block is hovered", async (t) => {
      const tooltip = { dispose: t.mock.fn() };
      const addResult = tooltip;
      t.mock.method(lumine.tooltips, "add", () => addResult);
      await main.gutterForEditor(editor).toggle();
      const block = blameElements()[0];
      const label = block.querySelector(".git-blame-label");
      const enter = t.mock.fn();
      const leave = t.mock.fn();
      label.addEventListener("mouseenter", enter);
      label.addEventListener("mouseleave", leave);
      block.dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, relatedTarget: editorElement }),
      );
      block
        .querySelector(".git-blame-author")
        .dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: block }));
      block.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: label }));

      assert.equal(enter.mock.callCount(), 1);
      assert.equal(leave.mock.callCount(), 0);
      block.dispatchEvent(
        new MouseEvent("mouseout", { bubbles: true, relatedTarget: editorElement }),
      );
      assert.equal(leave.mock.callCount(), 1);
      block.dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, relatedTarget: editorElement }),
      );
      assert.equal(enter.mock.callCount(), 2);

      assert.deepEqual(globalThis.callArgs(lumine.tooltips.add), [
        [
          label,
          {
            title: BLAME[0].summary,
            placement: "right",
            html: false,
          },
        ],
      ]);

      await main.gutterForEditor(editor).setVisible(false);
      assert.equal(tooltip.dispose.mock.callCount(), 1);
    });
  });

  describe("display layout", () => {
    it("includes the wrapped continuation of the block's last line", async () => {
      editor.setText(`one\n${"wrapped content ".repeat(12)}\nthree\nfour\n`);
      editor.update({
        softWrapped: true,
        softWrapMaxColumn: 20,
      });
      await main.gutterForEditor(editor).toggle();
      await settleDisplay();

      const endScreenRow = editor.screenPositionForBufferPosition([
        1,
        editor.lineTextForBufferRow(1).length,
      ]).row;
      assert.ok(endScreenRow > 1);
      assert.equal(blameDecorations()[0].getMarker().getEndScreenPosition().row, endScreenRow);
      assert.ok(
        Math.abs(
          blameElements()[0].getBoundingClientRect().height -
            (endScreenRow + 1) * editor.getLineHeightInPixels(),
        ) <= 1,
      );
      assert.equal(blameElements()[0].querySelectorAll(".git-blame-label").length, 1);
    });

    it("keeps the label visible while scrolling inside a long block", async (t) => {
      const tooltip = { dispose: t.mock.fn() };
      const addResult2 = tooltip;
      t.mock.method(lumine.tooltips, "add", () => addResult2);
      editor.setText(Array.from({ length: 80 }, (_, row) => `line ${row}`).join("\n"));
      const mockResult12 = {
        revision: null,
        lines: Array.from({ length: 80 }, (_, row) => blameLine(row + 1, SHA_ONE, "Ada")),
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult12);
      editorElement.setHeight(160);
      await main.gutterForEditor(editor).toggle();
      await settleDisplay();
      const before = repository.getBlame.mock.callCount();
      const block = blameElements()[0];
      const label = block.querySelector(".git-blame-label");
      const initialTop = label.getBoundingClientRect().top;

      editorElement.setScrollTop(20 * editor.getLineHeightInPixels() + 3);
      await settleDisplay();

      assert.ok(editorElement.getScrollTop() > 0);
      assert.ok(Math.abs(label.getBoundingClientRect().top - initialTop) <= 1);
      assert.ok(block.getBoundingClientRect().top < initialTop);
      assert.equal(blameElements().length, 1);
      assert.equal(repository.getBlame.mock.callCount(), before);
      block.dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, relatedTarget: editorElement }),
      );
      assert.equal(lumine.tooltips.add.mock.calls.at(-1).arguments[0], label);
      assert.ok(
        Math.abs(
          lumine.tooltips.add.mock.calls.at(-1).arguments[0].getBoundingClientRect().top -
            initialTop,
        ) <= 1,
      );

      editorElement.setScrollTop(0);
      await settleDisplay();
      assert.ok(Math.abs(label.getBoundingClientRect().top - initialTop) <= 1);
      assert.ok(
        Math.abs(label.getBoundingClientRect().top - block.getBoundingClientRect().top) <= 1,
      );
    });

    it("mounts a bounded set of commit blocks as the viewport moves", async (t) => {
      const tooltip = { dispose: t.mock.fn() };
      const addResult3 = tooltip;
      t.mock.method(lumine.tooltips, "add", () => addResult3);
      const count = 10000;
      const blame = main.gutterForEditor(editor);
      editor.setText(Array.from({ length: count }, (_, row) => `line ${row}`).join("\n"));
      const mockResult13 = {
        revision: null,
        lines: Array.from({ length: count }, (_, row) =>
          blameLine(row + 1, row % 2 === 0 ? SHA_ONE : SHA_TWO, "Ada"),
        ),
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult13);
      editorElement.setHeight(160);
      await blame.setVisible(true);
      await settleDisplay();
      const reads = repository.getBlame.mock.callCount();
      const top = blame.blocks[0];
      const oldLabel = top.item;
      const topMarker = top.marker;
      const target = blame.blocks[9000];
      assert.equal(blame.blocks.length, count);
      assert.ok(blame.markerLayer.getMarkerCount() < 80);
      assert.ok(top.item);
      assert.equal(target.item, null);
      assert.equal(target.marker, null);
      assert.ok(blameDecorations().length < 80);
      blame.onMouseOver({ target: top.item, relatedTarget: null });

      editor.getBuffer().setTextInRange(
        [
          [100, 0],
          [100, 0],
        ],
        "inserted\n",
      );
      editorElement.setScrollTop(9001 * editor.getLineHeightInPixels());
      editorElement.getComponent().updateSync();
      assert.equal(target.marker.getStartBufferPosition().row, 9001);
      assert.equal(top.item, null);
      assert.equal(topMarker.isDestroyed(), true);
      assert.equal(target.item?.isConnected, true);
      assert.equal(tooltip.dispose.mock.callCount(), 1);
      const open = t.mock.method(lumine.shell, "openExternal", async () => {});
      blame.onClick({ target: oldLabel, preventDefault() {} });
      assert.equal(open.mock.callCount(), 0);
      target.item.click();
      assert.equal(open.mock.callCount(), 1);
      assert.ok(blame.markerLayer.getMarkerCount() < 80);
      assert.ok(blameDecorations().length < 80);

      editorElement.setScrollTop(0);
      await settleDisplay();
      assert.equal(top.item?.isConnected, true);
      assert.ok(blame.markerLayer.getMarkerCount() < 80);
      assert.equal(target.marker, null);
      assert.equal(target.item, null);
      assert.equal(repository.getBlame.mock.callCount(), reads);
    });

    it("positions a newly mounted sticky label in the first frame after a jump", async () => {
      const blame = main.gutterForEditor(editor);
      editor.setText("line\n".repeat(4000));
      const lines = Array.from({ length: 4000 }, (_, i) =>
        blameLine(i + 1, i < 1800 ? SHA_ONE : SHA_TWO, "Author"),
      );
      repository.getBlame.mock.mockImplementation(async () => ({ lines }));
      editorElement.setHeight(160);
      await blame.setVisible(true);
      await settleDisplay();
      const origin = blame.blocks[0].label.getBoundingClientRect().top;
      assert.equal(blame.blocks[1].item, null);
      const sync = editorElement.isUpdatedSynchronously();
      editorElement.setUpdatedSynchronously(false);
      try {
        for (const row of [3200, 0]) {
          editorElement.setScrollTop(row * editor.getLineHeightInPixels());
          editorElement.getComponent().updateSync();
          const target = blame.blocks[row ? 1 : 0];
          assert.ok(target.label.isConnected);
          assert.ok(Math.abs(target.label.getBoundingClientRect().top - origin) <= 1);
        }
      } finally {
        editorElement.setUpdatedSynchronously(sync);
      }
    });

    it("does not move a label past the bottom of its block", async () => {
      editor.setText(Array.from({ length: 80 }, (_, row) => `line ${row}`).join("\n"));
      const mockResult14 = {
        revision: null,
        lines: Array.from({ length: 80 }, (_, row) =>
          blameLine(row + 1, row < 10 ? SHA_ONE : SHA_TWO, "Ada"),
        ),
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult14);
      editorElement.setHeight(160);
      await main.gutterForEditor(editor).toggle();
      await settleDisplay();
      const block = blameElements()[0];
      const label = block.querySelector(".git-blame-label");

      editorElement.setScrollTop(9 * editor.getLineHeightInPixels() + 3);
      await settleDisplay();

      assert.ok(label.getBoundingClientRect().bottom <= block.getBoundingClientRect().bottom + 1);
    });

    describe("smooth scrolling", () => {
      async function showSmoothGutter(blockRows = 240) {
        editor.setText(Array.from({ length: 240 }, (_, row) => `line ${row}`).join("\n"));
        const mockResult15 = {
          revision: null,
          lines: Array.from({ length: 240 }, (_, row) =>
            blameLine(row + 1, row < blockRows ? SHA_ONE : SHA_TWO, "Ada"),
          ),
        };
        repository.getBlame.mock.mockImplementation(async () => mockResult15);
        editorElement.setHeight(160);
        await main.gutterForEditor(editor).toggle();
        const component = editorElement.getComponent();
        // Cursor blink also schedules updateSync on its own timer. Keep it
        // paused while measuring the cost of the sticky label alone.
        component.debouncedResumeCursorBlinking.cancel();
        component.stopCursorBlinking();
        await settleDisplay();
        // Use the editor's real frame path, with a deterministic animation clock.
        component.scrollAnimator.raf = () => 0;
        component.scrollAnimator.caf = () => {};
        return component;
      }

      async function scrollFrames(component, top, inspectFrame) {
        const animator = component.scrollAnimator;
        animator.scrollTo({ top, duration: 240 });
        assert.equal(animator.isAnimating(), true);
        let frames = 0;
        while (animator.isAnimating() && frames < 100) {
          animator.advance(1000 / 60);
          // Measure the frame just committed by the editor. Waiting for the
          // label's separate rAF first would hide a one-frame lag.
          inspectFrame();
          frames++;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        assert.equal(animator.isAnimating(), false);
        assert.ok(frames > 2);
      }

      it("keeps the label still in every fractional scroll frame across tile boundaries", async (t) => {
        const originalPixelRatio = window.devicePixelRatio;
        try {
          window.devicePixelRatio = 1.25;
          assert.equal(window.devicePixelRatio, 1.25);
          const component = await showSmoothGutter();
          const block = blameElements()[0];
          const label = block.querySelector(".git-blame-label");
          const initialTop = label.getBoundingClientRect().top;
          const initialTile = component.mountedTileStartRow;
          const lineHeight = editor.getLineHeightInPixels();
          const before = repository.getBlame.mock.callCount();
          let maxMovement = 0;
          let crossedTileBoundary = false;
          let fractionalFrames = 0;
          const inspectFrame = () => {
            maxMovement = Math.max(
              maxMovement,
              Math.abs(label.getBoundingClientRect().top - initialTop),
            );
            crossedTileBoundary ||= component.mountedTileStartRow !== initialTile;
            if (!Number.isInteger(editorElement.getScrollTop())) fractionalFrames++;
          };

          await scrollFrames(component, 120 * lineHeight + 0.37, inspectFrame);
          const updateSync = t.mock.method(component, "updateSync");
          // The block starts far above the mounted tiles. Its sticky label
          // must not force the editor to render that off-screen row again.
          await scrollFrames(component, 120.5 * lineHeight + 0.63, inspectFrame);
          assert.equal(updateSync.mock.callCount(), 0, updateSync.mock.calls[0]?.stack?.stack);
          await scrollFrames(component, 2 * lineHeight + 0.63, inspectFrame);

          assert.equal(crossedTileBoundary, true);
          assert.ok(fractionalFrames > 2);
          assert.ok(maxMovement < 0.05, "maximum label movement within a sticky block");
          assert.equal(blameElements().length, 1);
          assert.equal(repository.getBlame.mock.callCount(), before);
        } finally {
          window.devicePixelRatio = originalPixelRatio;
        }
      });

      it("clamps to the block bottom in the same frame while scrolling both ways", async () => {
        const originalPixelRatio = window.devicePixelRatio;
        try {
          window.devicePixelRatio = 1.5;
          assert.equal(window.devicePixelRatio, 1.5);
          const component = await showSmoothGutter(12);
          const block = blameElements()[0];
          const label = block.querySelector(".git-blame-label");
          const initialTop = label.getBoundingClientRect().top;
          const lineHeight = editor.getLineHeightInPixels();
          let maxMovement = 0;
          let clampedFrames = 0;
          let stickyFrames = 0;
          const inspectFrame = () => {
            const blockBounds = block.getBoundingClientRect();
            const labelBounds = label.getBoundingClientRect();
            const expectedTop = Math.max(
              blockBounds.top,
              Math.min(initialTop, blockBounds.bottom - labelBounds.height),
            );
            maxMovement = Math.max(maxMovement, Math.abs(labelBounds.top - expectedTop));
            if (expectedTop < initialTop) clampedFrames++;
            else stickyFrames++;
          };

          await scrollFrames(component, 11.5 * lineHeight + 0.37, inspectFrame);
          await scrollFrames(component, 2 * lineHeight + 0.63, inspectFrame);

          assert.ok(clampedFrames > 2);
          assert.ok(stickyFrames > 2);
          assert.ok(maxMovement < 0.05, "maximum frame error at the block's sticky bottom");
        } finally {
          window.devicePixelRatio = originalPixelRatio;
        }
      });
    });

    it("reflows one block after folding and unfolding its own rows", async () => {
      await main.gutterForEditor(editor).toggle();
      await settleDisplay();
      const block = blameElements()[0];
      const before = repository.getBlame.mock.callCount();
      assert.ok(
        Math.abs(block.getBoundingClientRect().height - 2 * editor.getLineHeightInPixels()) <= 1,
      );

      editor.foldBufferRowRange(0, 1);
      await settleDisplay();
      assert.ok(
        Math.abs(block.getBoundingClientRect().height - editor.getLineHeightInPixels()) <= 1,
      );
      assert.equal(block.querySelectorAll(".git-blame-label").length, 1);

      editor.unfoldBufferRow(0);
      await settleDisplay();
      assert.ok(
        Math.abs(block.getBoundingClientRect().height - 2 * editor.getLineHeightInPixels()) <= 1,
      );
      assert.equal(repository.getBlame.mock.callCount(), before);
    });

    it("does not stack hidden commit blocks on a folded header", async () => {
      await main.gutterForEditor(editor).toggle();
      editor.foldBufferRowRange(0, 3);
      await settleDisplay();

      const displayed = blameElements().filter(
        (element) =>
          element.getBoundingClientRect().height > 0 &&
          getComputedStyle(element).visibility !== "hidden",
      );
      assert.equal(displayed.length, 1);
      assert.equal(displayed[0].dataset.sha, SHA_ONE);

      editor.unfoldBufferRow(0);
      await settleDisplay();
      assert.equal(
        blameElements().filter(
          (element) =>
            element.getBoundingClientRect().height > 0 &&
            getComputedStyle(element).visibility !== "hidden",
        ).length,
        3,
      );
    });

    it("places a block that starts inside a fold below the visible header", async () => {
      editor.setText("one\ntwo\nthree\nfour\nfive\nsix\n");
      const mockResult16 = {
        revision: null,
        lines: [
          blameLine(1, SHA_ONE, "Ada"),
          ...[2, 3, 4, 5].map((row) => blameLine(row, SHA_TWO, "Grace")),
          blameLine(6, SHA_ONE, "Ada"),
        ],
      };
      repository.getBlame.mock.mockImplementation(async () => mockResult16);
      await main.gutterForEditor(editor).toggle();
      await settleDisplay();

      editor.foldBufferRowRange(0, 2);
      await settleDisplay();
      const [header, continuation] = blameElements();
      const label = continuation.querySelector(".git-blame-label");
      const lineHeight = editor.getLineHeightInPixels();

      assert.equal(getComputedStyle(continuation).visibility, "visible");
      assert.equal(continuation.style.clipPath, `inset(${lineHeight}px 0px 0px)`);
      assert.ok(
        Math.abs(
          label.getBoundingClientRect().top - (header.getBoundingClientRect().top + lineHeight),
        ) <= 1,
      );
      assert.ok(
        label.getBoundingClientRect().bottom <= continuation.getBoundingClientRect().bottom + 1,
      );

      editor.unfoldBufferRow(0);
      await settleDisplay();
      assert.equal(continuation.style.clipPath, "");
      assert.ok(
        Math.abs(label.getBoundingClientRect().top - continuation.getBoundingClientRect().top) <= 1,
      );
    });
  });

  describe("width", () => {
    it("sets the width as a custom property on the editor", async () => {
      lumine.config.set("git-blame.columnWidth", 300);
      await main.gutterForEditor(editor).toggle();

      assert.equal(editorElement.style.getPropertyValue("--git-blame-column-width"), "300px");
    });

    it("does not leave a style element behind in the document head", async () => {
      await main.gutterForEditor(editor).toggle();
      assert.equal(document.getElementById("com.alexcorre.git-blame.style"), null);
    });

    // Widening the gutter narrows the text, so without this a soft-wrapped
    // editor re-wraps on every mousemove of the drag.
    it("declares a layout drag for as long as the handle is held", async (t) => {
      const drag = { dispose: t.mock.fn() };
      const beginLayoutDragResult = drag;
      t.mock.method(lumine.workspace, "beginLayoutDrag", () => beginLayoutDragResult);
      await main.gutterForEditor(editor).toggle();

      const handle = editorElement.querySelector(".git-blame-resize");
      handle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      assert.ok(lumine.workspace.beginLayoutDrag.mock.callCount() > 0);
      assert.equal(drag.dispose.mock.callCount(), 0);

      document.dispatchEvent(new MouseEvent("mouseup"));
      assert.ok(drag.dispose.mock.callCount() > 0);
    });
  });

  describe("teardown", () => {
    it("does not recreate the gutter when a destroyed controller's blame read finishes", async () => {
      let complete;
      const mockResult17 = new Promise((resolve) => {
        complete = resolve;
      });
      repository.getBlame.mock.mockImplementation(() => mockResult17);
      const blame = main.gutterForEditor(editor);
      const showing = blame.setVisible(true);
      await flushMicrotasks();

      blame.destroy();
      complete({ revision: null, lines: BLAME });

      assert.equal(await showing, false);
      await settleDisplay();
      assert.ok(!editor.gutterWithName(GUTTER_NAME));
      assert.equal(blameDecorations().length, 0);
      assert.equal(blameElements().length, 0);
    });

    it("ignores an unfinished refresh when the package deactivates", async () => {
      const blame = main.gutterForEditor(editor);
      await blame.setVisible(true);
      let complete;
      const mockResult18 = new Promise((resolve) => {
        complete = resolve;
      });
      repository.getBlame.mock.mockImplementation(() => mockResult18);
      const rendering = blame.render();
      await flushMicrotasks();

      await lumine.packages.deactivatePackage("git-blame");
      complete({ revision: null, lines: BLAME });

      assert.equal(await rendering, false);
      await settleDisplay();
      assert.ok(!editor.gutterWithName(GUTTER_NAME));
      assert.equal(blameDecorations().length, 0);
      assert.equal(blameElements().length, 0);
    });

    it("removes the gutter and its decorations when the package deactivates", async () => {
      await main.gutterForEditor(editor).toggle();
      assert.equal(blameElements().length, 3);

      await lumine.packages.deactivatePackage("git-blame");

      assert.equal(blameElements().length, 0);
      assert.ok(!editor.gutterWithName(GUTTER_NAME));
    });
  });
});
