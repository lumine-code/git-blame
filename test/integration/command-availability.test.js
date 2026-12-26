const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const mainModule = require("../../lib/main");

describe("Git Blame command availability", () => {
  let main, editor, repository, status, entry, gutter;
  beforeEach((t) => {
    main = Object.create(mainModule);
    main.gutters = new Map();
    editor = {
      getPath: () => "/project/file",
      getGrammar: () => ({ scopeName: "source.test" }),
      isDestroyed: () => false,
    };
    main.editorForEvent = () => editor;
    status = { initialized: true, head: { oid: "commit" } };
    repository = { getStatusSnapshot: () => status, getStatusEntry: () => entry };
    t.mock.method(lumine.repositories, "getForPath", () => repository);
  });

  it("requires a saved editor in a repository with committed history", () => {
    assert.equal(main.canToggle({}), true);
    status.head = null;
    assert.equal(main.canToggle({}), false);
    status.head = { oid: "commit" };
    entry = { untracked: true };
    assert.equal(main.canToggle({}), false);
    entry = { ignored: true };
    assert.equal(main.canToggle({}), false);
    repository = null;
    assert.equal(main.canToggle({}), false);
    editor = null;
    assert.equal(main.canToggle({}), false);
  });

  it("always allows closing an already visible gutter for the same editor", () => {
    gutter = { isVisible: () => true };
    main.gutters.set(editor, gutter);
    repository = null;
    assert.equal(main.canToggle({}), true);
  });
});
