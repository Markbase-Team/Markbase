import DM_SANS from "../../../packages/platform/ui/src/fonts/dm-sans-latin-wght.woff2";

/**
 * The brand font for the two pages main draws itself, the organize toast and
 * the offline notice. They load no stylesheet and no file, so the font is in
 * the page. The other windows load @markbase/ui/font.css.
 */
export const BRAND_FONT_FACE = `@font-face { font-family: "DM Sans"; src: url("${DM_SANS}") format("woff2"); font-weight: 100 1000; }`;
