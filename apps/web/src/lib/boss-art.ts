import type { BossType } from "./boss";

// The six cartoon bosses on the badges of /boss, as SVG drawn in a 400 by 230
// box. The page and scripts/boss-images.ts (the pictures people share) both
// draw from here, so a badge looks the same in a post and on the site.

type Look = { hair: string; eyes: string; mouth: string; /** What stands beside them. */ x: string; /** Opacity of the person. */ o?: number };

const LOOKS: Record<BossType, Look> = {
 ghost:{hair:'',eyes:'<path d="M168 112h20M212 112h20" stroke-width="6"/>',mouth:'<path d="M186 146h28"/>',x:'',o:.45},
 mixed:{hair:'<path d="M146 92c0-46 108-46 108 0-30-20-70-20-108 0z" fill="#2b1027"/>',eyes:'<circle cx="178" cy="112" r="6" fill="#2b1027"/><circle cx="222" cy="112" r="6" fill="#2b1027"/>',mouth:'<path d="M180 144q10-10 20 0t20 0"/>',x:'<g stroke="none"><path d="M40 86h74v-20l38 34-38 34v-20H40z" fill="#e5264b"/><path d="M360 86h-74v-20l-38 34 38 34v-20h74z" fill="#2f6fed"/></g>'},
 micro:{hair:'<path d="M144 96c-4-50 116-50 112 0l-14-16h-84z" fill="#6b2b1a"/>',eyes:'<circle cx="178" cy="112" r="5" fill="#2b1027"/><path d="M164 98l24 6M236 98l-24 6"/>',mouth:'<path d="M184 150q16-12 32 0"/>',x:'<circle cx="226" cy="112" r="34" fill="#dff4ff" fill-opacity=".75" stroke-width="8"/><circle cx="226" cy="112" r="14" fill="#2b1027"/><path d="M250 137l42 48" stroke-width="14"/>'},
 vibes:{hair:'<path d="M142 118c-20-80 136-80 116 0 0-30-20-42-58-42s-58 12-58 42z" fill="#e5264b"/>',eyes:'<path d="M156 102h40v12q-20 18-40 0zM204 102h40v12q-20 18-40 0zM196 106h8" fill="#2b1027"/>',mouth:'<path d="M180 142q24 20 42-4"/>',x:'<path d="M322 60l-10 36" stroke-width="7"/><path d="M280 96h60l-9 74h-42z" fill="#ff9ec4"/><path d="M274 96h72" stroke-width="8"/><path d="M285 126h50" stroke-width="3"/>'},
 old:{hair:'<path d="M138 78h124M158 78V34h84v44z" fill="#2b1027"/>',eyes:'<circle cx="178" cy="112" r="6" fill="#2b1027"/><circle cx="222" cy="112" r="15" fill="#fff"/><circle cx="222" cy="112" r="6" fill="#2b1027"/><path d="M236 118q10 30 0 54" stroke-width="3"/>',mouth:'<path d="M164 142q18-16 36 0 18-16 36 0-18 14-36 2-18 12-36-2z" fill="#2b1027"/>',x:'<circle cx="326" cy="92" r="38" fill="#fff"/><path d="M326 92V66M326 92l-18 10"/>'},
 dream:{hair:'<path d="M144 100c-8-60 120-60 112 0-20-8-34-20-42-30-14 16-40 26-70 30z" fill="#7a3d12"/>',eyes:'<path d="M168 114q10-12 20 0M212 114q10-12 20 0"/>',mouth:'<path d="M176 138q24 28 48 0z" fill="#fff"/>',x:'<path d="M292 88h52v36q0 22-26 22t-26-22zM344 98q22 0 20 16t-22 14" fill="#fff"/><path d="M306 74q-8-10 0-20M326 74q-8-10 0-20" stroke-width="4"/>'}
};

/** The inside of the portrait's `<svg viewBox="0 0 400 230">`. */
export function bossArt(type: BossType): string {
  const p = LOOKS[type];
  return `<g stroke="#2b1027" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"><g opacity="${p.o||1}"><path d="M96 236q4-58 74-62h60q70 4 74 62z" fill="#3b4b8f"/><path d="M176 172l24 30 24-30z" fill="#fff"/><path d="M200 200l-9 10 9 26 9-26z" fill="#e5264b"/><path d="M146 96q0-44 54-44t54 44v24q0 54-54 54t-54-54z" fill="#ffd9b8"/>${p.hair}${p.eyes}${p.mouth}</g>${p.x}</g>`;
}
