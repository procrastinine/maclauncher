const React = require('react');

let current;
const react = { ...React };
for (const hook of ['useState', 'useRef', 'useEffect', 'useId', 'useMemo', 'useSyncExternalStore']) {
  react[hook] = (...args) => current ? current[hook](...args) : React[hook](...args);
}

// Exercise component event handlers and asynchronous state without a browser.
function componentHarness(Component, props) {
  const slots = [];
  let cursor = 0, effects = [];
  const hooks = {
    useMemo(create, dependencies) {
      const index = cursor++, previous = slots[index];
      if (!previous || !dependencies || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i])))
        slots[index] = { dependencies, value: create() };
      return slots[index].value;
    },
    useId() { const index = cursor++;return (slots[index] ||= {id: `test-control-${index}`}).id; },
    // Each render reads the store; a test re-renders after a change.
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => {
        slots[index].value = typeof value === 'function' ? value(slots[index].value) : value;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      return slots[index] ||= { current: initial };
    },
    useEffect(effect, dependencies) {
      const index = cursor++, previous = slots[index];
      if (!previous || !dependencies || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
        slots[index] = { dependencies };
        effects.push(() => { previous?.cleanup?.();slots[index].cleanup = effect(); });
      }
    }
  };
  return {
    render() {
      cursor = 0;current = hooks;
      let tree;
      try { tree = Component(props); } finally { current = undefined; }
      const pending = effects;effects = [];for (const effect of pending) effect();
      return tree;
    },
    async settle() { await new Promise(resolve => setImmediate(resolve));return this.render(); },
    close() { for (const slot of slots) slot?.cleanup?.(); }
  };
}

// The Runtimes panel is built from nested components. Within a harness render,
// expand replaces each named component's element by its output, so their hooks
// run through the harness and their controls appear in the returned tree.
const RUNTIME_PANEL_COMPONENTS = ['ShaderCollections', 'RuntimeSectionModels', 'SectionModelReader', 'RuntimeSectionsPanel', 'RuntimeVersionsCard',
  'VersionsBody', 'LocalRefresh', 'RuntimeInstalledCard', 'InstalledControls', 'InstalledRows'];
function expand(node, names = RUNTIME_PANEL_COMPONENTS) {
  if (Array.isArray(node)) return node.map(child => expand(child, names));
  if (!React.isValidElement(node)) return node;
  if (typeof node.type === 'function' && names.includes(node.type.name)) {
    const output = expand(node.type(node.props), names);
    return node.key === null ? output : React.createElement(React.Fragment, { key: node.key }, output);
  }
  if (node.props.children === undefined || typeof node.props.children === 'function') return node;
  return React.cloneElement(node, { children: expand(node.props.children, names) });
}

module.exports = { react, componentHarness, expand, RUNTIME_PANEL_COMPONENTS };
