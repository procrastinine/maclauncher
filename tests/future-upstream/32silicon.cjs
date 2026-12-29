const fs = require("node:fs"), path = require("node:path");
const { githubRoutes, githubRelease, githubScenarios } = require("../helpers/future-upstream.cjs");
const repository = "JacksonDam/32Silicon";
const releases = ["v0.3.0", "v0.2.1.2"].map(tag =>
  githubRelease(repository, tag, ["32Silicon.app.zip", "32Silicon-library-sources.tar.xz"]));
const scenarios = githubScenarios(repository, releases);
scenarios.renamedAsset.usable = true;

module.exports = { managers: ["32silicon"], current: githubRoutes(repository, releases), scenarios,
  layout: {
    write(root) {
      const file = "32Silicon.app/Contents/Resources/Runtime/32silicon";
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "", { mode: 0o755 });
      return file;
    },
    resolve: root => require("../../src/modules/mac32/runtime/32silicon").resolveExecutable(root)
  }
};
