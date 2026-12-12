const fs = require("node:fs");
const path = require("node:path");
const Writable = require("../../shared/writable-input");

// Wine's server reads the export name of a "Wine placeholder DLL" to
// locate its builtin and Unix module. The placeholder has a single read-only
// export directory, no entry point or code. Both publisher files stay intact.
function arm64Placeholder(name) {
  if (!/^[a-z0-9-]{1,80}\.dll$/.test(name)) throw new Error("Invalid Wine builtin name.");
  const pe = 0x80, optional = pe + 24, section = optional + 0xf0, raw = 0x200, rva = 0x1000;
  const data = Buffer.alloc(0x400), size = 40 + name.length + 1;
  data.write("MZ"); data.writeUInt32LE(pe, 60); data.write("Wine placeholder DLL", 64);
  data.write("PE", pe); data.writeUInt16LE(0xaa64, pe + 4); data.writeUInt16LE(1, pe + 6);
  data.writeUInt16LE(0xf0, pe + 20); data.writeUInt16LE(0x2022, pe + 22);
  data.writeUInt16LE(0x20b, optional);
  data.writeUInt32LE(0x200, optional + 8);
  data.writeBigUInt64LE(0x180000000n, optional + 24);
  data.writeUInt32LE(0x1000, optional + 32); data.writeUInt32LE(0x200, optional + 36);
  data.writeUInt16LE(6, optional + 40); data.writeUInt16LE(6, optional + 48);
  data.writeUInt32LE(0x2000, optional + 56); data.writeUInt32LE(raw, optional + 60);
  data.writeUInt16LE(3, optional + 68);
  // Wine validates NX compatibility and dynamic base on every ARM64 image.
  data.writeUInt16LE(0x0140, optional + 70);
  data.writeUInt32LE(16, optional + 108);
  data.writeUInt32LE(rva, optional + 112); data.writeUInt32LE(size, optional + 116);
  data.write(".edata", section);
  data.writeUInt32LE(size, section + 8); data.writeUInt32LE(rva, section + 12);
  data.writeUInt32LE(0x200, section + 16); data.writeUInt32LE(raw, section + 20);
  data.writeUInt32LE(0x40000040, section + 36);
  data.writeUInt32LE(rva + 40, raw + 12); data.write(name, raw + 40);
  return data;
}

// A signed launcher derives its first builtin path from the publisher's
// ntdll. Give GPTK pairs unique names in the private view so Wine's own
// d3d11, dxgi etc. cannot win that lookup. Prefix placement and restoration
// use the same ledger as the other selected Windows libraries.
async function gptkAliases(view, layout, dllRoot, linkFile, signal, layer) {
  const shared = view?.env?.CX_APPLEGPTK_LIBD3DSHARED_PATH;
  if (!shared || layout.primaryWindows !== "aarch64-windows" || layout.architecture !== "arm64") return [];
  const result = [];
  for (const [relative, file] of Object.entries(view.links)) {
    const stem = /^lib\/wine\/aarch64-windows\/([a-z0-9-]+)\.dll$/.exec(relative)?.[1];
    if (!stem) continue;
    const helper = view.links[`lib/wine/${layout.unixName}/${stem}.so`];
    if (!helper || fs.realpathSync(helper) !== fs.realpathSync(shared)) continue;
    const name = stem + ".dll", alias = "maclauncher-gptk-" + stem;
    await linkFile(file, path.join(dllRoot, layout.primaryWindows, alias + ".dll"), signal);
    await linkFile(layer || helper, path.join(dllRoot, layout.unixName, alias + ".so"), signal);
    const source = path.join(dllRoot, "placeholders", "arm64", name);
    Writable.assertOwnDirectory(dllRoot, path.dirname(source));
    const bytes = arm64Placeholder(alias + ".dll");
    const current = fs.lstatSync(source, { throwIfNoEntry: false });
    if (!current) Writable.atomicWrite(source, bytes, { root: dllRoot });
    else if (!current.isFile() || current.size !== bytes.length || !fs.readFileSync(source).equals(bytes))
      throw new Error("The private Wine builtin mapping changed.");
    result.push({ name, machine: 0xaa64, source });
  }
  return result;
}

module.exports = { gptkAliases };
