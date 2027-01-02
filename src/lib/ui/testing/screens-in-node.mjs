// A screen of the app in Node, for the tests of what its buttons do: the screen's own code with
// all that it is made of, on a real SQLite. React is a small stand-in, the kit is only named, and
// what the phone itself brings (its windows, its folders, its printers) is what the test gives.
//
// It says what is on the screen and what a press does. It says nothing of how that looks, nor of
// a phone: a browser and the devices do.
import { readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const isFile = (file) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

// --- React ----------------------------------------------------------------------------------

const Fragment = Symbol("Fragment");
// The component that is being drawn, and which of its hooks comes next.
let drawing = null;

// A component or an element of the kit where it stands on the screen. As long as the same one is
// drawn there again, with the same key, it keeps what its hooks hold.
const newPlace = (type) => ({ type, hooks: [], inside: new Map(), drawn: 0, isGone: false });

const sameDeps = (one, other) =>
  one !== undefined && other !== undefined && one.length === other.length && one.every((value, index) => Object.is(value, other[index]));
function hook(first) {
  const { place, next } = drawing;
  drawing.next += 1;
  if (next === place.hooks.length) place.hooks.push(first());
  return place.hooks[next];
}

function state(initial) {
  const { root, place } = drawing;
  const held = hook(() => ({ value: typeof initial === "function" ? initial() : initial }));
  held.set ??= (update) => {
    const value = typeof update === "function" ? update(held.value) : update;
    if (place.isGone || Object.is(value, held.value)) return;
    held.value = value;
    // Said while the component itself is drawn, it is drawn once more before anything else is.
    if (drawing?.place === place) drawing.isStale = true;
    else root.draw();
  };
  return [held.value, held.set];
}
const ref = (initial) => hook(() => ({ current: initial }));
function memo(make, deps) {
  const held = hook(() => ({ deps: undefined }));
  if (!sameDeps(held.deps, deps)) Object.assign(held, { deps, value: make() });
  return held.value;
}
function effect(work, deps) {
  const { root } = drawing;
  const held = hook(() => ({ deps: undefined, isEffect: true }));
  if (!sameDeps(held.deps, deps) || !held.hasRun) root.effects.push({ held, work, deps });
}
function effectEvent(work) {
  const held = hook(() => ({ call: (...given) => held.work(...given) }));
  held.work = work;
  return held.call;
}
const element = (type, props, key) => ({ isElement: true, type, props: props ?? {}, key: key ?? null });

const react = {
  Fragment,
  useState: state,
  useRef: ref,
  useMemo: memo,
  useCallback: (work, deps) => memo(() => work, deps),
  useEffect: effect,
  useLayoutEffect: effect,
  useEffectEvent: effectEvent,
  createContext: (value) => ({ value }),
  useContext: (context) => context.value,
};
const runtime = { Fragment, jsx: element, jsxs: element };

function leave(place) {
  place.isGone = true;
  for (const held of place.hooks) if (held.isEffect) held.clean?.();
  for (const inside of place.inside.values()) leave(inside);
}

// Draws a node at its place. What comes of it is the tree of the kit: the names, with what they are given.
function drawn(root, node, above, name) {
  if (node === null || node === undefined || typeof node === "boolean") return null;
  if (Array.isArray(node)) return node.map((one, index) => drawn(root, one, above, `${name}/${one?.key ?? index}`)).filter((one) => one !== null);
  if (!node.isElement) return node;
  const { type, props, key } = node;
  if (type === Fragment) return drawn(root, props.children, above, `${name}/${key ?? ""}`);
  const own = `${name}/${key ?? ""}`;
  let place = above.inside.get(own);
  if (place?.type !== type) {
    if (place) leave(place);
    place = newPlace(type);
    above.inside.set(own, place);
  }
  place.drawn = root.pass;
  if (typeof type === "function") {
    let result;
    let isStale = true;
    for (let times = 0; isStale; times += 1) {
      if (times > 25) throw new Error(`${type.name} is drawn over and over again.`);
      drawing = { root, place, next: 0, isStale: false };
      try {
        result = type(props);
      } finally {
        isStale = drawing.isStale;
        drawing = null;
      }
    }
    return drawn(root, result, place, "it");
  }
  // An element of the kit can be given others beside its children: they are drawn in its place.
  const given = Object.fromEntries(Object.entries(props).map(([prop, value]) => [prop, value?.isElement ? drawn(root, value, place, prop) : value]));
  return { kit: type, props: { ...given, children: undefined }, inside: drawn(root, props.children, place, "children") };
}

function sweep(place, pass) {
  for (const [name, inside] of place.inside) {
    if (inside.drawn === pass) sweep(inside, pass);
    else {
      leave(inside);
      place.inside.delete(name);
    }
  }
}

// --- The app ----------------------------------------------------------------------------------

// What stands in for a module, by the name it is asked for: "@/lib/navigation", "expo-print".
const standIns = new Map();
const register = Symbol.for("screens in Node");
globalThis[register] = standIns;

const kitNames = [...readFileSync(path.join(src, "lib", "ui", "index.ts"), "utf8").matchAll(/export \{([^}]*)\}/g)].flatMap(([, names]) =>
  names
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "" && !name.startsWith("type ")),
);
standIns.set("react", react);
standIns.set("react/jsx-runtime", runtime);
standIns.set("@/lib/ui", Object.fromEntries(kitNames.map((name) => [name, name.startsWith("use") ? () => () => undefined : name])));

const nameOf = (file) => `@/${path.relative(src, file).replaceAll("\\", "/")}`.replace(/(\/index)?\.tsx?$/, "");
registerHooks({
  resolve(specifier, context, next) {
    if (standIns.has(specifier)) return { url: `stand-in:${specifier}`, format: "module", shortCircuit: true };
    const isOurs = specifier.startsWith("@/") || (specifier.startsWith(".") && context.parentURL?.startsWith("file:"));
    if (isOurs) {
      const file = specifier.startsWith("@/") ? path.join(src, specifier.slice(2)) : fileURLToPath(new URL(specifier, context.parentURL));
      const found = [file, `${file}.ts`, `${file}.tsx`, path.join(file, "index.ts"), path.join(file, "index.tsx")].find(isFile);
      if (found && standIns.has(nameOf(found))) return { url: `stand-in:${nameOf(found)}`, format: "module", shortCircuit: true };
      if (found) return { url: pathToFileURL(found).href, format: "module", shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith("stand-in:")) {
      const name = url.slice("stand-in:".length);
      const lines = Object.keys(standIns.get(name)).map((one) => (one === "default" ? "export default it.default;" : `export const ${one} = it.${one};`));
      return {
        format: "module",
        shortCircuit: true,
        source: [`const it = globalThis[Symbol.for("screens in Node")].get(${JSON.stringify(name)});`, ...lines].join("\n"),
      };
    }
    if (url.startsWith("file:") && url.endsWith(".json") && !url.includes("/node_modules/")) {
      return { format: "module", shortCircuit: true, source: `export default ${readFileSync(fileURLToPath(url), "utf8")};` };
    }
    if (url.startsWith("file:") && /\.tsx?$/.test(url) && !url.includes("/node_modules/")) {
      const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
        fileName: fileURLToPath(url),
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.ReactJSX, isolatedModules: true },
      });
      return { format: "module", shortCircuit: true, source: outputText };
    }
    return next(url, context);
  },
});

// Says what stands in for a module. Its functions are asked for `worldOf()` where two screens differ.
export const standIn = (name, exports) => standIns.set(name, exports);
// What the screen that is being drawn was opened with.
export const worldOf = () => drawing.root.world;

// An element of the kit that is on the screen, with those that are in it or were given to it.
const isNode = (one) => one !== null && typeof one === "object" && "kit" in one;
function everyNode(tree) {
  if (Array.isArray(tree)) return tree.flatMap(everyNode);
  return isNode(tree) ? [tree, ...everyNode(tree.inside), ...Object.values(tree.props).filter(isNode).flatMap(everyNode)] : [];
}

// Opens a screen by its module and its name. `world` is what its stand-ins go by, and can be changed since.
export async function openScreen(module, name, world, props = {}) {
  const screens = await import(
    module.startsWith("@/") ? pathToFileURL(["", ".ts", ".tsx"].map((end) => path.join(src, `${module.slice(2)}${end}`)).find(isFile)).href : module
  );
  const top = newPlace("top");
  let tree = null;
  let isWaiting = false;
  let failure = null;
  const root = {
    world,
    pass: 0,
    effects: [],
    draw() {
      if (isWaiting) return;
      isWaiting = true;
      queueMicrotask(() => {
        isWaiting = false;
        if (!top.isGone) now();
      });
    },
  };
  function now() {
    try {
      root.pass += 1;
      tree = drawn(root, element(screens[name], props), top, "screen");
      sweep(top, root.pass);
      const effects = root.effects.splice(0);
      for (const { held, work, deps } of effects) {
        held.clean?.();
        Object.assign(held, { deps, hasRun: true, clean: work() ?? null });
      }
    } catch (error) {
      failure = error;
    }
  }
  now();

  const all = (kit) => {
    if (failure) throw failure;
    return everyNode(tree).filter((node) => node.kit === kit);
  };
  const until = async (isSo, what = "what was waited for", patience = 4000) => {
    const end = Date.now() + patience;
    while (!isSo()) {
      if (Date.now() > end) throw new Error(`The screen never had ${what}. It says: ${texts().join(" | ")}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  // Every word on it, in the order of the screen.
  const texts = () =>
    everyNode([tree]).flatMap((node) => [
      ...["title", "subtitle", "label", "text", "description"].map((prop) => node.props[prop]).filter((value) => typeof value === "string"),
      ...[node.inside].flat().filter((value) => typeof value === "string"),
    ]);
  return {
    world,
    all,
    until,
    texts,
    says: (words) => texts().some((text) => text.includes(words)),
    button: (label) => all("Button").find((node) => node.props.label === label && !node.props.disabled) ?? null,
    draw: () => root.draw(),
    // Whatever is on its way has come, and is drawn.
    settle: async (moments = 12) => {
      for (let index = 0; index < moments; index += 1) await new Promise((resolve) => setTimeout(resolve, 2));
      if (failure) throw failure;
    },
    close: () => leave(top),
  };
}
