const manifest = require("./manifest.json");
const manager = require("./runtime/manager");
const silicon = require("./runtime/32silicon");
const { createProvider } = require("./provider");

module.exports = { id: manifest.id, manifest, detectGame: () => null,
  runtimeManagers: [manager, silicon],
  runtimeProviders: [createProvider({ manager }), createProvider({ manager: silicon })] };

module.exports = require("../shared/decompilation/native").withTools(module.exports);
