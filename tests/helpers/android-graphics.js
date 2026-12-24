const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

// The presenter and overlay use the runtime's Android log sink. Compile its
// C sources separately so the Objective-C++ link retains their C ABI.
function logObjects(native, directory, flags = []) {
  return ['android-log.c', 'process-ids.c'].map(file => {
    const output = path.join(directory, file + '.o');
    const result = spawnSync('clang', ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', ...flags,
      '-I' + native, '-c', path.join(native, file), '-o', output], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return output;
  });
}

module.exports = { logObjects };
