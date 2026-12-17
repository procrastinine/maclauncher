const Harness = require("./helpers/future-upstream.cjs");
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const MsgTool = require("../src/modules/shared/runtime/msg-tool");

const repository = "lifegpc/msg-tool";
const release = version => Harness.githubRelease(repository, `v${version}`,
  ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc"].map(target => `msg_tool-v${version}-${target}.zip`));

test("msg-tool lists alpha tags as previews while the newest stable release stays the default", async t => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "msg-tool-catalog-"));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  // The publisher marks its alpha builds as ordinary releases.
  Harness.network.routes = Harness.githubRoutes(repository, [release("0.4.0-alpha.3"), release("0.4.0-alpha.2"), release("0.3.1"), release("0.3.0")]);
  try { await MsgTool.refreshCatalog({ userDataDir, force: true }); } finally { Harness.network.routes = null; }
  const versions = [...new Set(MsgTool.core.listDiscoveredCatalog({ userDataDir }).map(row => row.version))];
  assert.deepEqual(versions, ["0.4.0-alpha.3", "0.4.0-alpha.2", "0.3.1"]);
  assert.equal(MsgTool.resolveSelection({}, {}, userDataDir).version, "0.3.1");
});
