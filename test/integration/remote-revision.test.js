const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  RemoteRevision,
  parseRemote,
  render,
  templateForHost,
} = require("../../lib/remote-revision");

describe("remote-revision", () => {
  describe("parseRemote", () => {
    it("parses an https remote", () => {
      assert.deepEqual(parseRemote("https://github.com/owner/repo.git"), {
        host: "github.com",
        project: "owner",
        repo: "repo",
      });
    });

    it("parses an scp-style ssh remote", () => {
      assert.deepEqual(parseRemote("git@github.com:owner/repo.git"), {
        host: "github.com",
        project: "owner",
        repo: "repo",
      });
    });

    it("parses an ssh:// remote", () => {
      assert.deepEqual(parseRemote("ssh://git@github.com/owner/repo.git"), {
        host: "github.com",
        project: "owner",
        repo: "repo",
      });
    });

    it("keeps a nested group in the project", () => {
      // Upstream matched only the last two path segments, so the group was
      // dropped and the resulting link 404'd.
      assert.deepEqual(parseRemote("https://gitlab.com/group/subgroup/repo.git"), {
        host: "gitlab.com",
        project: "group/subgroup",
        repo: "repo",
      });
    });

    it("tolerates a missing .git suffix and a trailing slash", () => {
      assert.deepEqual(parseRemote("https://github.com/owner/repo/"), {
        host: "github.com",
        project: "owner",
        repo: "repo",
      });
    });

    it("returns null for something that is not a remote", () => {
      assert.equal(parseRemote(""), null);
      assert.equal(parseRemote(null), null);
      assert.equal(parseRemote("not a url"), null);
      assert.equal(parseRemote("https://github.com/owner"), null);
    });
  });

  describe("templateForHost", () => {
    it("recognises the three hosts it knows", () => {
      assert.ok(templateForHost("github.com").includes("/commit/"));
      assert.ok(templateForHost("gitlab.com").includes("/commit/"));
      assert.ok(templateForHost("bitbucket.org").includes("/commits/"));
    });

    it("recognises a subdomain of a known host", () => {
      assert.notEqual(templateForHost("www.github.com"), null);
    });

    it("does not match a host that merely contains the name", () => {
      // Upstream tested /github.com/ with unescaped dots against the whole
      // remote, so `githubXcom.example.org` matched.
      assert.equal(templateForHost("github-com.example.org"), null);
      assert.equal(templateForHost("notgithub.com.example.org"), null);
    });

    it("returns null for an unknown host", () => {
      assert.equal(templateForHost("git.example.com"), null);
    });
  });

  describe("render", () => {
    it("substitutes every placeholder it knows", () => {
      assert.equal(
        render("https://{host}/{project}/{repo}/commit/{revision}", {
          host: "h",
          project: "p",
          repo: "r",
          revision: "abc",
        }),
        "https://h/p/r/commit/abc",
      );
    });

    it("leaves an unknown placeholder alone", () => {
      assert.equal(render("{nope}/{repo}", { repo: "r" }), "{nope}/r");
    });

    it("does not evaluate the template", () => {
      // The template can come from a repository's own git config, so it must
      // never be compiled into a function the way lodash templates were.
      const evil = "https://x/{revision}<%= (()=>{throw new Error('ran')})() %>";
      assert.equal(
        render(evil, { revision: "abc" }),
        "https://x/abc<%= (()=>{throw new Error('ran')})() %>",
      );
    });
  });

  describe("RemoteRevision", () => {
    it("builds a GitHub commit url", () => {
      const remote = new RemoteRevision("git@github.com:owner/repo.git");
      assert.equal(remote.url("abc123"), "https://github.com/owner/repo/commit/abc123");
    });

    it("builds a Bitbucket commit url with its different path", () => {
      const remote = new RemoteRevision("https://bitbucket.org/owner/repo.git");
      assert.equal(remote.url("abc123"), "https://bitbucket.org/owner/repo/commits/abc123");
    });

    it("uses a custom template ahead of a known host", () => {
      const remote = new RemoteRevision(
        "https://github.com/owner/repo.git",
        "https://mirror.example.com/{project}/{repo}/c/{revision}",
      );
      assert.equal(remote.url("abc123"), "https://mirror.example.com/owner/repo/c/abc123");
    });

    it("uses a custom template for an unknown host", () => {
      const remote = new RemoteRevision(
        "https://git.example.com/owner/repo.git",
        "https://git.example.com/{project}/{repo}/commit/{revision}",
      );
      assert.equal(remote.url("abc123"), "https://git.example.com/owner/repo/commit/abc123");
    });

    it("returns null when there is nowhere to link to", () => {
      assert.equal(new RemoteRevision("https://git.example.com/owner/repo").url("abc"), null);
      assert.equal(new RemoteRevision(null).url("abc"), null);
      assert.equal(new RemoteRevision("git@github.com:owner/repo.git").url(null), null);
    });
  });
});
