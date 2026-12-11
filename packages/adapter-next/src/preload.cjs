// Preloaded into the project's own `next dev` (NODE_OPTIONS --require). Adds the UI Lab source-stamping
// loader to Next's webpack config WITHOUT touching next.config.*: wraps Next's internal loadConfig().
// Next's config exports are non-configurable getters, so the wrap happens at require time (Module._load).
/* eslint-disable */
const Module = require("module");

const root = process.env.UILAB_ROOT;
const loader = process.env.UILAB_LOADER;
if (root && loader) {
  const origLoad = Module._load;
  const wrappedExports = new WeakMap();
  const patched = new WeakSet();

  const wrapLoadConfig = (loadConfig) => async function uilabLoadConfig(...args) {
    const config = await loadConfig.apply(this, args);
    if (config && typeof config === "object" && !patched.has(config)) {
      patched.add(config);
      // Frames should look like the app: no Next dev badge in every frame (the error overlay still shows).
      config.devIndicators = false;
      const user = config.webpack;
      config.webpack = (cfg, ctx) => {
        const out = typeof user === "function" ? user(cfg, ctx) : cfg;
        out.module.rules.unshift({
          test: /\.[jt]sx$/,
          enforce: "pre",
          include: [root],
          exclude: /[\\/](node_modules|\.next|\.uilab)[\\/]/,
          use: [{ loader, options: { root } }],
        });
        return out;
      };
    }
    return config;
  };

  Module._load = function (request, parent, isMain) {
    const exp = origLoad.apply(this, arguments);
    if (exp && typeof exp === "object" && typeof exp.default === "function" && exp.default.name === "loadConfig" && "normalizeConfig" in exp) {
      let w = wrappedExports.get(exp);
      if (!w) {
        w = { __esModule: true };
        for (const k of Object.keys(exp)) if (k !== "default") Object.defineProperty(w, k, { enumerable: true, get: () => exp[k] });
        const wrapped = wrapLoadConfig(exp.default);
        Object.defineProperty(w, "default", { enumerable: true, get: () => wrapped });
        wrappedExports.set(exp, w);
      }
      return w;
    }
    return exp;
  };
}
