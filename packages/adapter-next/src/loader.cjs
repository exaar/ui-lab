// Webpack pre-loader for Next: stamps JSX with data-uilab-src / -name / -nav (same stamper as react-vite).
/* eslint-disable */
const path = require("path");
const { pathToFileURL } = require("url");

let stamper;
module.exports = function uilabStampLoader(code, map) {
  const done = this.async();
  const { root } = this.getOptions();
  const rel = path.relative(root, this.resourcePath).replace(/\\/g, "/");
  stamper ??= import(pathToFileURL(path.join(__dirname, "../../adapter-react-vite/src/stamp.ts")).href);
  stamper.then(
    (m) => {
      const r = m.stampJsx(code, rel);
      r ? done(null, r.code, r.map) : done(null, code, map);
    },
    (e) => done(e)
  );
};
