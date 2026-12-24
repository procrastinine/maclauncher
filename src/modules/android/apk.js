const apk = require(require("./runtime-source").file("apk.js"));
module.exports = apk;

// Earlier included helpers inventory library names without their ZIP sizes.
// Keep their archive and manifest validation. Newer helpers already filter
// placeholders in the first directory pass and need no compatibility adapter.
if (!apk.nativeLibraryEntry) {
  const nativeLibraryPath = name => /^lib\/[^/]+\/[^/]+\.so$/.test(name);
  const nativeLibraryEntry = entry => entry.uncompressedSize > 0 && nativeLibraryPath(entry.name);
  function inspectApk(file, options) {
    const metadata = apk.inspectApk(file, options);
    if (!metadata.libraries.length) return metadata;
    const libraries = apk.withApk(file, ({ entries }) => entries.filter(nativeLibraryEntry).map(entry => entry.name));
    if (libraries.length === metadata.libraries.length) return metadata;
    const architectures = [...new Set(libraries.map(name => name.split("/")[1]))].sort();
    const supported = options?.nativeArchitectures ?? ["arm64-v8a"];
    const incompatible = "The APK does not include native libraries compatible with the installed Android runtime.";
    const limitations = metadata.limitations.filter(message => message !== incompatible);
    if (architectures.length && !supported.some(abi => architectures.includes(abi))) limitations.push(incompatible);
    return { ...metadata, libraries, architectures, limitations };
  }
  module.exports = { ...apk, inspectApk, nativeLibraryPath, nativeLibraryEntry };
}
