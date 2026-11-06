import React, { useEffect } from "react";

/**
 * The per-route metadata of the public marketing site.
 *
 * There is no react-helmet in the project, so the tags are written into
 * `document.head` directly: the title, the description, the canonical URL,
 * the Open Graph tags and the Twitter card. Every tag is removed first, so
 * navigating between two marketing routes never leaves a stale tag behind.
 */

const SITE_NAME = "RestroPro";

/** The public origin of the site. */
const SITE_URL =
  (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_FRONTEND_DOMAIN) ||
  (typeof window !== "undefined" ? window.location.origin : "");

/** The tags this component owns. */
const MANAGED = [
  ["meta", "name", "description"],
  ["meta", "name", "robots"],
  ["meta", "property", "og:type"],
  ["meta", "property", "og:site_name"],
  ["meta", "property", "og:title"],
  ["meta", "property", "og:description"],
  ["meta", "property", "og:url"],
  ["meta", "property", "og:image"],
  ["meta", "name", "twitter:card"],
  ["meta", "name", "twitter:title"],
  ["meta", "name", "twitter:description"],
  ["meta", "name", "twitter:image"],
  ["link", "rel", "canonical"],
];

function removeManagedTags() {
  if (typeof document === "undefined") return;
  for (const [tag, attribute, value] of MANAGED) {
    const selector = `${tag}[${attribute}="${value}"]`;
    document.head.querySelectorAll(selector).forEach((node) => node.remove());
  }
}

function upsertMeta(attribute, key, content) {
  if (!content) return;
  let node = document.head.querySelector(`meta[${attribute}="${key}"]`);
  if (!node) {
    node = document.createElement("meta");
    node.setAttribute(attribute, key);
    document.head.appendChild(node);
  }
  node.setAttribute("content", content);
}

/**
 * @param {object} props
 * @param {string} props.title the page title (the site name is appended)
 * @param {string} [props.description] the meta description
 * @param {string} [props.path] the path of the route (for the canonical URL)
 * @param {string} [props.image] the Open Graph image
 * @param {boolean} [props.noIndex] when true the page is not indexed
 */
export default function Seo({ title, description, path = "/", image, noIndex = false }) {
  useEffect(() => {
    if (typeof document === "undefined") return;

    removeManagedTags();

    const fullTitle = title ? `${title} | ${SITE_NAME}` : SITE_NAME;
    document.title = fullTitle;

    upsertMeta("name", "description", description);
    upsertMeta("name", "robots", noIndex ? "noindex, nofollow" : "index, follow");

    const url = SITE_URL ? `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}` : path;

    upsertMeta("property", "og:type", "website");
    upsertMeta("property", "og:site_name", SITE_NAME);
    upsertMeta("property", "og:title", fullTitle);
    upsertMeta("property", "og:description", description);
    upsertMeta("property", "og:url", url);
    upsertMeta("property", "og:image", image);

    upsertMeta("name", "twitter:card", image ? "summary_large_image" : "summary");
    upsertMeta("name", "twitter:title", fullTitle);
    upsertMeta("name", "twitter:description", description);
    upsertMeta("name", "twitter:image", image);

    let canonical = document.head.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    canonical.setAttribute("href", url);
  }, [title, description, path, image, noIndex]);

  return null;
}
