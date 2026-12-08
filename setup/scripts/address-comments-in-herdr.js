const path = require("path");

function loadLib(app) {
  // The shared helpers live in the ik/widgets plugin.
  const lib = app.plugins?.plugins?.["ik-widgets"]?.lib;
  if (!lib) throw new Error("This command needs the ik/widgets plugin to be enabled.");
  return lib;
}

module.exports = async (params) => {
  const app = params?.app || globalThis.app;
  const basePath = app?.vault?.adapter?.basePath;
  const W = loadLib(app);
  const scriptRel = W.map.note("launcher_script");
  if (!scriptRel || !basePath) {
    const msg = W.map.status().warning || 'Missing "launcher script" setting.';
    if (params?.obsidian?.Notice) new params.obsidian.Notice(`Address Comments: ${msg}`, 6000);
    else if (typeof Notice !== "undefined") new Notice(`Address Comments: ${msg}`, 6000);
    return { ok: false, error: msg };
  }
  const scriptPath = path.join(basePath, scriptRel);
  const openInHerdr = require(scriptPath);
  return openInHerdr({
    ...(params || {}),
    variables: {
      ...(params?.variables || {}),
      mode: "comments",
    },
  });
};
