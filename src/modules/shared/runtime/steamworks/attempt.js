// Steam is an addition to a launch, never a condition for it. A Steam step
// that cannot be completed, for example because Steam is not installed or not
// running, a Steam API library or bridge is missing, or the game's Steam ABI
// has no match, is logged and the game starts without it. Cancelling Play
// still stops the launch.
function cancelled(error, context) {
  return Boolean(context?.signal?.aborted) || error?.name === "AbortError" || error?.code === "ABORT_ERR";
}

async function attemptSteam(step, { context, label = "Steam", fallback = null } = {}) {
  try {
    return await step();
  } catch (error) {
    if (cancelled(error, context)) throw error;
    context?.logger?.warn?.(`[steam] Starting without ${label}: ${error?.message || String(error)}`);
    return typeof fallback === "function" ? fallback(error) : fallback;
  }
}

module.exports = { attemptSteam };
