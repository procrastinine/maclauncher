import {ChildProcess} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const retirements = new WeakMap();
const applicationGroups = new WeakMap();

export const processRunning = child => child && child.pid && child.exitCode == null && child.signalCode == null;

// A native fork can outlive its JVM or ART leader with the application's
// Binder sockets, log pipes and writable files still open. Start retirement at
// the leader's exit, while the detached group is still ours. Never look up a
// group again once it has disappeared or signal a saved PID on a later close.
export function ownApplicationGroup(child, {detached = true, graceMs = 1500, killMs = 1500} = {}) {
  if (!detached || !(child instanceof ChildProcess) || !(child.pid > 1) || applicationGroups.has(child)) return;
  const group = {pending:false};
  applicationGroups.set(child, group);
  const pid = child.pid;
  let denied;
  const signal = value => {
    try { process.kill(-pid, value); return true; }
    catch (error) {
      if (error.code === 'ESRCH') return false;
      // Darwin can retain the group briefly with only zombie members.
      // No member can receive the signal then, so killpg returns EPERM.
      // Probe for disappearance within the existing grace period. A
      // persistent denial still blocks release and must not escalate.
      if (error.code === 'EPERM') { denied ??= error; return true; }
      throw error;
    }
  };
  async function drain() {
    for (const [value,timeout] of [['SIGTERM',graceMs],['SIGKILL',killMs]]) {
      if (!signal(value)) return;
      const deadline = performance.now() + timeout;
      for (;;) {
        if (!signal(0)) return;
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        await delay(Math.min(remaining,25));
      }
      if (denied) throw denied;
    }
    throw Object.assign(Error('Android application descendants did not exit.'), {pid});
  }
  const finish = () => {
    group.pending = true;
    group.done = drain().then(() => { group.pending = false; });
    // stopProcess reports a failed retirement to the resource owner.
    group.done.catch(() => {});
  };
  if (processRunning(child)) child.prependOnceListener('exit', finish);
  else finish();
}

/** Optional observation retains the original operation and rejection. */
export function observeRetirement(phase, operation, observer) {
  if (typeof observer !== 'function') return operation;
  const report = state => {
    try { void Promise.resolve(observer({ phase, state })).catch(() => {}); } catch {}
  };
  return async () => {
    report('started');
    try { const value = await operation(); report('fulfilled'); return value; }
    catch (error) { report('rejected'); throw error; }
  };
}

export function waitForExit(child, milliseconds) {
  if (!processRunning(child)) return Promise.resolve(true);
  return new Promise(resolve => {
    let timer;
    const done = () => {
      clearTimeout(timer);
      child.removeListener('exit', done);
      child.removeListener('close', done);
      resolve(!processRunning(child));
    };
    child.once('exit', done);
    child.once('close', done);
    timer = setTimeout(done, milliseconds);
    if (!processRunning(child)) done();
  });
}

function signalProcess(child, signal, group) {
  if (!processRunning(child)) return;
  let failure;
  if (group) try { process.kill(-child.pid, signal); return; }
  catch (error) { failure = error; }
  if (processRunning(child)) try {
    if (child.kill(signal) === false) return failure || Error('Android process signal was not delivered.');
  } catch (error) { return error; }
}

/** Runtime files and descriptors outlive every process that can write them.
 * A successful kill request alone does not establish process retirement. */
export function stopProcess(child, { graceMs = 2000, killMs = 2000, initialSignal = 'SIGTERM', group = true } = {}) {
  if (!processRunning(child)) return applicationGroups.get(child)?.done ?? Promise.resolve();
  const existing = retirements.get(child);
  if (existing) return existing;
  const retired = (async () => {
    let failure = initialSignal ? signalProcess(child, initialSignal, group) : undefined;
    if (await waitForExit(child, graceMs)) return applicationGroups.get(child)?.done;
    failure = signalProcess(child, 'SIGKILL', group) || failure;
    if (!await waitForExit(child, killMs)) throw Object.assign(
      Error('Android process did not exit.', failure ? {cause: failure} : undefined), {pid: child.pid});
    return applicationGroups.get(child)?.done;
  })();
  retirements.set(child, retired);
  return retired;
}

/** Every independent owned closer runs, while the first failure stays intact. */
export async function retireAll(operations) {
  let failed = false, failure;
  for (const operation of operations) try { await operation(); }
  catch (error) { if (!failed) { failed = true; failure = error; } }
  if (failed) throw failure;
}

export async function stopProcesses(children, options) {
  const outcomes = await Promise.allSettled([...new Set(children)].map(child => stopProcess(child, options)));
  const failed = outcomes.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Failed signaling is not permission to release files still in use. */
export function requireRetired(children) {
  const pids = [...new Set(children)].filter(child => processRunning(child) || applicationGroups.get(child)?.pending).map(child => child.pid);
  if (pids.length) throw Object.assign(Error('Android processes are still running.'), {pids});
}
