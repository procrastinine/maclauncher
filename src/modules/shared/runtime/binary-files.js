const fs = require('node:fs'), path = require('node:path');
const { inspectFile } = require('./translator-description');
const { logicalName, selectLogicalLibraries } = require('../../../core/logical-libraries');
const { peArchitecture } = require('../../../core/binary-arch');

// Choose by actual machine/slices, independently of a publisher's folder names.
// Both compatibility and materialization consume this exact file set.
function binaryFiles(files, { machine, architecture, requiredPaths = [], integration = 'native' } = {}) {
  const binaries = [], passthrough = [];
  for (const entry of files) {
    const file = fs.existsSync(entry.path) ? inspectFile(entry) : entry;
    if (file.format === 'pe' || file.format === 'macho') binaries.push(file);
    else passthrough.push(file);
  }
  const guestArch = peArchitecture(machine);
  const result = selectLogicalLibraries({ build: { binaries }, hostArch: architecture, guestArch, integration });
  const missing = [];
  for (const item of result.excluded) {
    const alternatives = binaries.filter(file => logicalName(file) === item.logicalName);
    const required = alternatives.find(file => requiredPaths.includes(file.path)), file = required || alternatives[0];
    if (!required && result.binaries.some(selected => selected.format === file.format)) continue;
    const reason = file.format === 'pe' ? `No PE machine ${guestArch}` : `No ${architecture} CPU slice`;
    missing.push({ file, reason: `${reason} for ${path.basename(file.path)}` });
  }
  return { files: [...result.binaries, ...passthrough], missing };
}

module.exports = { binaryFiles };
