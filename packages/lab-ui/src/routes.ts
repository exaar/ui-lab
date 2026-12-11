// Route templates (PLAN #79), the lab UI's copy of core/src/groups.ts: /project/[slug], /user/:id, /docs/[...path].
const path = (u: string) => {
  let s = u.replace(/^https?:\/\/[^/]+/, "");
  if (s.startsWith("#")) s = "/" + s;
  return s.replace(/\?[^#]*/, "").replace(/(.)\/+$/, "$1") || "/";
};
export const isTemplateRoute = (route: string) => /\[[^\]]+\]|(^|\/):[A-Za-z_]/.test(route);
export function templateMatch(template: string, route: string) {
  const src = path(template).split("/").map((seg) =>
    /^\[\[?\.\.\.[^\]]+\]\]?$/.test(seg) ? ".+" : /^\[[^\]]+\]$/.test(seg) || /^:[A-Za-z_]\w*$/.test(seg) ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ).join("/");
  return new RegExp("^" + src + "$").test(path(route));
}
