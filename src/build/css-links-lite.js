'use strict';

/**
 * Workers-runtime stand-in for ./css-links.js (esbuild alias, scripts/build-game-ssr.js).
 * The static build purges the CSS per page (fs + postcss + cheerio); a request-time render cannot afford that, so the
 * bundle build computes each stylesheet's CSS for everything the game templates can render (css-links.js templateCss).
 */
const { renderCssMarkup } = require('./css-links-markup');

// Stylesheet href (with the CSS asset version) → its inline CSS; a stylesheet of another version stays a link.
const PAGE_CSS = process.env.GAME_PAGE_CSS;

const renderCssLinks = (cssFiles) => renderCssMarkup(cssFiles, (file) => PAGE_CSS[file]);

// The layout's per-page CSS inlining step: nothing to do, the head already carries the page CSS.
const applyPageCss = (html) => html;

module.exports = { renderCssLinks, applyPageCss };
