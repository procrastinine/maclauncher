const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { installCheatsRuntime } = require("../src/modules/shared/mvmz/cheats/runtime");

test("cheat file polling retries an incomplete write at the same timestamp", t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maclauncher-cheats-sync-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cheatsFilePath = path.join(root, "cheats.json");
  const window = new EventTarget();
  const api = installCheatsRuntime({
    DEFAULT_CHEATS: { enabled: true, speed: 1 },
    normalizeCheats: raw => ({ enabled: raw?.enabled !== false, speed: Number(raw?.speed) || 1 }),
    cheatsFilePath,
    window,
    document: {},
    enablePatcher: false,
    enableToolsUi: false
  });
  fs.writeFileSync(cheatsFilePath, '{"speed":');
  const timestamp = new Date(Date.now() + 2000);
  fs.utimesSync(cheatsFilePath, timestamp, timestamp);
  t.mock.timers.tick(500);
  assert.equal(api.getCheatsState().speed, 1);
  fs.writeFileSync(cheatsFilePath, '{"enabled":false,"speed":3}');
  fs.utimesSync(cheatsFilePath, timestamp, timestamp);
  t.mock.timers.tick(500);
  assert.equal(api.getCheatsState().speed, 3);
  assert.equal(api.getCheatsState().enabled, false);
});

test("holding the Tools hotkey or composing text does not repeatedly toggle it", t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const window = new EventTarget();
  window.location = {};
  installCheatsRuntime({
    DEFAULT_CHEATS: { enabled: true },
    normalizeCheats: raw => ({ enabled: raw?.enabled !== false }),
    window,
    document: { body: null, getElementById: () => null },
    enableFileSync: false,
    enablePatcher: false
  });
  let toggles = 0;
  window.__maclauncher_toolsUiV2RequestToggle = () => toggles++;
  for (const flags of [{ repeat: true }, { isComposing: true }, {}]) {
    const event = new Event("keydown", { cancelable: true });
    Object.assign(event, { key: "t", metaKey: true, shiftKey: true, ...flags });
    window.dispatchEvent(event);
  }
  assert.equal(toggles, 1);
});

test("the bare 1 key reaches the game and only Cmd/Ctrl-Shift-T toggles Tools", t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const window = new EventTarget();
  window.location = {};
  installCheatsRuntime({
    DEFAULT_CHEATS: { enabled: true },
    normalizeCheats: raw => ({ enabled: raw?.enabled !== false }),
    window,
    document: { body: null, getElementById: () => null },
    enableFileSync: false,
    enablePatcher: false
  });
  let toggles = 0;
  window.__maclauncher_toolsUiV2RequestToggle = () => toggles++;
  const press = flags => {
    const event = new Event("keydown", { cancelable: true });
    Object.assign(event, flags);
    window.dispatchEvent(event);
    return event;
  };
  for (const flags of [{ key: "1", code: "Digit1", keyCode: 49 }, { key: "1", code: "Numpad1", keyCode: 97 }]) {
    assert.equal(press(flags).defaultPrevented, false, flags.code);
  }
  assert.equal(toggles, 0);
  assert.equal(press({ key: "T", ctrlKey: true, shiftKey: true }).defaultPrevented, true);
  assert.equal(toggles, 1);
});

// Records the markup and styles the panel mounts, without a browser.
function mountToolsMarkup(t, options = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const appended = [];
  const styles = [];
  const element = tagName => {
    const classes = new Set();
    const attrs = {};
    return {
      tagName: tagName.toUpperCase(), nodeType: 1, id: "", innerHTML: "", textContent: "",
      classList: {
        add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
        toggle: (name, force) => (force ?? !classes.has(name)) ? classes.add(name) : classes.delete(name)
      },
      classes,
      setAttribute: (name, value) => { attrs[name] = String(value); },
      getAttribute: name => attrs[name] ?? null,
      querySelector: () => null,
      remove() {}
    };
  };
  const window = new EventTarget();
  window.location = {};
  const document = {
    readyState: "complete",
    body: { appendChild: el => appended.push(el) },
    head: { appendChild: el => styles.push(el) },
    getElementById: () => null,
    createElement: element
  };
  installCheatsRuntime({
    DEFAULT_CHEATS: { enabled: true },
    normalizeCheats: raw => ({ enabled: raw?.enabled !== false }),
    window,
    document,
    enableFileSync: false,
    enablePatcher: false,
    ...options
  });
  const root = appended.find(el => el.id === "maclauncher-tools");
  assert.ok(root, "the Tools root was mounted");
  return { root, css: styles.map(style => style.textContent).join("\n") };
}

test("Tools mounts a top-right gear that opens a full-height right-edge panel", t => {
  const { root, css } = mountToolsMarkup(t);
  assert.doesNotMatch(root.innerHTML, /class="handle"/);
  assert.doesNotMatch(css, /\.handle/);
  const gear = root.innerHTML.match(/<button class="gear"[^>]*>/)?.[0];
  assert.ok(gear, "the gear button is mounted");
  assert.match(gear, /aria-label="Tools"/);
  assert.match(gear, /title="Tools \(Ctrl\/Cmd \+ Shift \+ T\)"/);
  assert.match(gear, /tabindex="-1"/);
  assert.match(root.innerHTML, /<button class="gear"[^>]*>\s*<svg/);
  assert.match(root.innerHTML, /<div class="scrim" aria-hidden="true"><\/div>/);
  assert.doesNotMatch(root.innerHTML, /1 ·/, "the subtitle names only the shortcut");
  const rule = selector => css.match(new RegExp(`${selector.replace(/[.]/g, "\\.")}\\{([^}]*)\\}`))?.[1] || "";
  assert.match(rule("#maclauncher-tools .gear"), /top:6px;right:6px;width:24px;height:24px/);
  const panel = rule("#maclauncher-tools .panel");
  assert.match(panel, /top:0;right:0;bottom:0;width:380px;max-width:92vw;/);
  assert.doesNotMatch(panel, /border-radius|height:/, "the panel is flush with the window edges at full height");
  assert.doesNotMatch(panel, /backdrop-filter/, "the opaque panel does not blur the game behind it every frame");
  assert.match(css, /(^|\n)#maclauncher-tools\.open \.gear\{display:none\}/, "the panel's close button takes the gear's place");
  assert.match(rule("#maclauncher-tools .header"), /padding:6px 6px 6px 12px/);
  assert.match(rule("#maclauncher-tools .close"), /width:24px;height:24px/);
  assert.match(root.innerHTML, /<div class="heading">\s*<span class="title">MacLauncher Tools<\/span>\s*<span class="subtitle">Ctrl\/Cmd \+ Shift \+ T<\/span>/);
  assert.match(panel, /display:none/);
  assert.doesNotMatch(css, /transition:transform/, "the panel opens and closes without a slide");
  assert.match(rule("#maclauncher-tools.open .panel"), /display:flex/);
  assert.equal(root.classes.has("hide-gear"), false);
});

test("hiding the Tools button hides the gear and keeps the panel", t => {
  const { root, css } = mountToolsMarkup(t, { toolsButtonVisible: false });
  assert.equal(root.classes.has("hide-gear"), true);
  assert.match(css, /#maclauncher-tools\.hide-gear \.gear\{display:none\}/);
  assert.match(root.innerHTML, /class="panel"/);
});
