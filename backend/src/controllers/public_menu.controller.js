/**
 * Public marketing menu controller (read-only, no auth).
 *
 * Embedding documentation lives in `public_menu.service.js`; the essentials
 * are also advertised in the response headers:
 *   X-Public-Menu-Embed: iframe; json
 */

const publicMenuService = require("../services/public_menu.service");
const { AppError } = require("../utils/errors");

const fail = (error) => {
  if (error && error.status) throw error;
  console.error(error);
  throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
};

/**
 * GET /api/v1/public-menu/:tenantRef?lang=en
 *
 * Strictly read-only (only GET is mounted), rate limited by the route, cache
 * friendly via `Cache-Control: public, max-age=…`.
 */
exports.menu = async (req, res) => {
  try {
    const { payload, headers } = await publicMenuService.getPublicMenu(req.params.tenantRef, {
      lang: req.query.lang,
    });
    for (const [key, value] of Object.entries(headers)) res.set(key, value);
    return res.status(200).json({ success: true, ...payload });
  } catch (error) {
    return fail(error);
  }
};

/**
 * GET /api/v1/public-menu/:tenantRef/embed — a minimal, self-contained HTML
 * menu page for an <iframe>.
 */
exports.embed = async (req, res) => {
  try {
    const { payload, headers } = await publicMenuService.getPublicMenu(req.params.tenantRef, {
      lang: req.query.lang,
    });
    for (const [key, value] of Object.entries(headers)) res.set(key, value);

    const escape = (value) =>
      String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const sections = payload.categories
      .map(
        (category) => `
      <section>
        <h2>${escape(category.title)}</h2>
        <ul>
          ${category.items
            .map(
              (item) => `<li>
                <strong>${escape(item.title)}</strong>
                <span class="price">${escape(item.price_formatted)}</span>
                ${item.description ? `<p>${escape(item.description)}</p>` : ""}
              </li>`
            )
            .join("\n          ")}
        </ul>
      </section>`
      )
      .join("\n");

    return res
      .status(200)
      .type("html")
      .send(`<!DOCTYPE html>
<html lang="${escape(payload.lang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escape(payload.tenant.name || "Menu")}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 720px; margin: 0 auto; padding: 16px; color: #1a2e1a; }
  h1 { margin-bottom: 0; }
  .hours { color: #5a6b5a; font-size: 0.9em; }
  .price { float: right; font-variant-numeric: tabular-nums; }
  li { list-style: none; border-bottom: 1px dashed #d7e0d7; padding: 8px 0; overflow: hidden; }
  ul { padding: 0; }
</style>
</head>
<body>
  <h1>${escape(payload.tenant.name || "Menu")}</h1>
  <p class="hours">${payload.opening_hours.opens ? `${escape(payload.opening_hours.opens)} – ${escape(payload.opening_hours.closes || "")}` : ""}</p>
  ${sections}
</body>
</html>`);
  } catch (error) {
    return fail(error);
  }
};
