const path = require("node:path");

function execution(context = {}) {
  const selected = context.runtimeSettings?.execution ?? "jvm";
  if (selected !== "jvm" && selected !== "art") throw new Error("The Android execution engine is unsupported.");
  return selected;
}

function networkBlocked(context = {}) {
  return context.runtimeSettings?.networkIsolation !== false || context.networkAllowed === false;
}

function packagePayload(payload, artSupplier) {
  if (!artSupplier) return payload;
  const arm32Version = artSupplier.manifest.android.architectures.includes("armeabi-v7a") ? 1 : 0;
  return { ...payload, profile: { ...payload.profile, arm32Version } };
}

function platformServiceOptions({ context, payload, platformPayload = payload, java }) {
  if ((payload.profile?.processIdentityVersion ?? 0) !== (platformPayload.profile?.processIdentityVersion ?? 0))
    throw new Error("The Android application and platform runtime use incompatible process identities.");
  return { userDataDir: context.userDataDir, runtimeRoot: platformPayload.root,
    runtimeIdentity: platformPayload.runtimeIdentity, javaPath: java.javaPath, moduleRoot: __dirname };
}

/** ART's extra image belongs to application execution. Profile services use
 * the selected verified common JVM closure, with its own complete identity. */
async function resolvePlatformRuntime({ context, payload }, dependencies = {}) {
  if (!dependencies.resolvePlatformRuntime && (!payload.runtimeIdentity || !payload.runtimeDeclaration?.files))
    throw new Error("The Android runtime identity is unavailable.");
  const platformPayload = dependencies.resolvePlatformRuntime
    ? await dependencies.resolvePlatformRuntime({ signal: context.signal })
    : await require("./runtime").resolveForLaunch({ root: payload.root, signal: context.signal }, payload.runtimeDeclaration);
  platformServiceOptions({ context, payload, platformPayload, java: {} });
  return platformPayload;
}

/** Both VM entries enroll in the same profile owners with the same account
 * selection and session network policy. Only process execution is supplied by
 * the VM adapter. Resolve selection at launch, independently of open UI views. */
function serviceOptions({ context, payload, platformPayload = payload, java, installed }) {
  const base = platformServiceOptions({ context, payload, platformPayload, java });
  return {
    processIdentityVersion: payload.profile?.processIdentityVersion,
    lazyProfileServicesVersion: payload.profile?.lazyProfileServicesVersion,
    descriptorSender: path.join(payload.root, "native/android-supervisor-send"),
    platformOptions: platformPayload.profile?.platformServicesVersion === 1 ? {
      ...base, systemServices: platformPayload.profile?.systemServicesVersion === 1
    } : undefined,
    accountOptions: platformPayload.profile?.sharedAccountsVersion === 1 &&
      (platformPayload.profile?.frameworkServicesVersion === 1 || installed?.google?.enabled) ? {
        ...base, account: require("./google-accounts").selected(context.userDataDir, installed?.google?.accountId),
        networkAllowed: !networkBlocked(context)
      } : undefined
  };
}

/** Keep the game and its service APKs on one engine and ABI profile. Each
 * engine starts service preparation as soon as its own runtime is ready. */
async function preparePackages({ entry, context, payload, java, timing, engine }, dependencies = {}) {
  const Preparation = require("./prepare");
  const prepared = await timing.measure("package", () => (dependencies.prepare || Preparation.prepareApk)(entry, {
    userDataDir: context.userDataDir, payload, java, execution: engine, signal: context.signal,
    onToolProcessSpawn: context.onToolProcessSpawn, retain: true
  }));
  const release = prepared.root ? await Preparation.retainPrepared(prepared) : () => {};
  function prepareInstalled() {
    const pending = timing.measure("installed-packages", () =>
      (dependencies.prepareInstalledServices || require("./service-packages").prepareInstalled)(
        entry, prepared, context, payload, java, { execution: engine }));
    // Metadata and graphics can finish first. The caller joins this promise
    // on success and during retirement, even when a parallel operation fails.
    pending.catch(() => {});
    return pending;
  }
  return { prepared, release, prepareInstalled };
}

async function configureApplication({ config, entry, context, prepared, payload, java, timing, engine }, dependencies = {}) {
  await timing.measure("metadata", () =>
    require("./package-metadata").applyLaunchIdentity(config, entry, prepared, payload, java, context));
  if (engine === "art" || payload.profile?.mediaInputsVersion === 1) {
    await timing.measure("media-inputs", () =>
      require("./media-inputs").configureLaunch(config, entry, context, payload, dependencies.mediaSelection));
  }
  const blockNetwork = networkBlocked(context);
  if (engine === "art" || config.networkAllowed != null) config.networkAllowed = blockNetwork ? 0 : 1;
  const browser = require("./web-links").prepareLaunch(config, context, dependencies);
  return { blockNetwork, browser };
}

module.exports = { execution, networkBlocked, serviceOptions, platformServiceOptions, resolvePlatformRuntime,
  packagePayload, preparePackages, configureApplication };
