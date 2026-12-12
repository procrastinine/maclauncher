const fs = require("node:fs"), path = require("node:path");
const { githubRoutes, githubRelease, githubScenarios } = require("../helpers/future-upstream.cjs");
const repository = "nullmoth/daisy";
const releases = ["v1.3", "v1.2"].map(tag => githubRelease(repository, tag, ["DAISY.zip"]));
const scenarios = githubScenarios(repository, releases);
scenarios.renamedAsset.usable = true;

module.exports = { managers: ["daisy"], current: githubRoutes(repository, releases), scenarios,
  layout: {
    write(root) {
      const file = path.join("DAISY.app", "Contents", "MacOS", "DAISY");
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "", { mode: 0o755 });
      return file;
    },
    resolve: root => require("../../src/modules/daisy/runtime/manager").resolveExecutable(root)
  }
};
