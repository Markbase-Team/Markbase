import type { BossType } from "./boss";

// The cartoon bosses on the badges of /boss, as SVG drawn in a 400 by 230
// box. The page and /boss/image (the pictures people share) both
// draw from here, so a badge looks the same in a post and on the site.

type Look = { hair: string; eyes: string; mouth: string; /** What stands beside them. */ x: string; /** Opacity of the person. */ o?: number };

const LOOKS: Record<BossType, Look> = {
  ghost: {hair:'',eyes:'<path d="M168 112h20M212 112h20" stroke-width="6"/>',mouth:'<path d="M186 146h28"/>',x:'',o:.45},
  changer: {hair:'<path d="M146 92c0-46 108-46 108 0-30-20-70-20-108 0z" fill="#2b1027"/>',eyes:'<circle cx="178" cy="112" r="6" fill="#2b1027"/><circle cx="222" cy="112" r="6" fill="#2b1027"/>',mouth:'<path d="M180 144q10-10 20 0t20 0"/>',x:'<g stroke="none"><path d="M40 86h74v-20l38 34-38 34v-20H40z" fill="#e5264b"/><path d="M360 86h-74v-20l-38 34 38 34v-20h74z" fill="#2f6fed"/></g>'},
  micro: {hair:'<path d="M144 96c-4-50 116-50 112 0l-14-16h-84z" fill="#6b2b1a"/>',eyes:'<circle cx="178" cy="112" r="5" fill="#2b1027"/><path d="M164 98l24 6M236 98l-24 6"/>',mouth:'<path d="M184 150q16-12 32 0"/>',x:'<circle cx="226" cy="112" r="34" fill="#dff4ff" fill-opacity=".75" stroke-width="8"/><circle cx="226" cy="112" r="14" fill="#2b1027"/><path d="M250 137l42 48" stroke-width="14"/>'},
  vibes: {hair:'<path d="M142 118c-20-80 136-80 116 0 0-30-20-42-58-42s-58 12-58 42z" fill="#e5264b"/>',eyes:'<path d="M156 102h40v12q-20 18-40 0zM204 102h40v12q-20 18-40 0zM196 106h8" fill="#2b1027"/>',mouth:'<path d="M180 142q24 20 42-4"/>',x:'<path d="M322 60l-10 36" stroke-width="7"/><path d="M280 96h60l-9 74h-42z" fill="#ff9ec4"/><path d="M274 96h72" stroke-width="8"/><path d="M285 126h50" stroke-width="3"/>'},
  dream: {hair:'<path d="M144 100c-8-60 120-60 112 0-20-8-34-20-42-30-14 16-40 26-70 30z" fill="#7a3d12"/>',eyes:'<path d="M168 114q10-12 20 0M212 114q10-12 20 0"/>',mouth:'<path d="M176 138q24 28 48 0z" fill="#fff"/>',x:'<path d="M292 88h52v36q0 22-26 22t-26-22zM344 98q22 0 20 16t-22 14" fill="#fff"/><path d="M306 74q-8-10 0-20M326 74q-8-10 0-20" stroke-width="4"/>'},
  asap: {
    hair: '<path d="M146 96c-6-54 114-54 108 0-10-16-24-22-34-18-8-10-22-10-30 0-16-4-34 4-44 18z" fill="#2b1027"/>',
    eyes: '<circle cx="178" cy="112" r="14" fill="#fff"/><circle cx="222" cy="112" r="14" fill="#fff"/><circle cx="183" cy="112" r="5" fill="#2b1027"/><circle cx="227" cy="112" r="5" fill="#2b1027"/><path d="M264 92q-9 14 0 18 9-4 0-18z" fill="#6fb7ff" stroke-width="3"/>',
    mouth: '<path d="M182 140h36v14h-36z" fill="#fff"/><path d="M194 140v14M206 140v14" stroke-width="3"/>',
    x: '<path d="M296 62q4-16 20-14M356 62q-4-16-20-14" fill="#e5264b"/><circle cx="326" cy="98" r="36" fill="#fff"/><path d="M326 98V74M326 98l16 8"/><path d="M302 130l-8 12M350 130l8 12"/>',
  },
  credit: {
    hair: '<path d="M144 100c-10-62 124-66 114-4-26-4-44-14-54-26-12 16-34 28-60 30z" fill="#2b1027"/>',
    eyes: '<circle cx="178" cy="112" r="6" fill="#2b1027"/><path d="M212 112q10-9 20 0"/>',
    mouth: '<path d="M172 134q28 34 56 0z" fill="#fff"/>',
    x: '<path d="M296 68h-16q0 26 20 26M352 68h16q0 26-20 26"/><path d="M324 114v22"/><path d="M296 58h56v28q0 30-28 30t-28-30z" fill="#ffd52e"/><path d="M304 134h40v14h-40z" fill="#ffd52e"/><path d="M324 70l4 8 9 1-7 6 2 9-8-4-8 4 2-9-7-6 9-1z" fill="#fff" stroke-width="3"/>',
  },
  typo: {
    hair: '<path d="M146 98l-14-22 20 4-4-28 20 18 8-28 18 22 16-24 12 26 22-18-4 28 22-6-14 28c-30-22-72-22-102 0z" fill="#e5264b"/>',
    eyes: '<circle cx="178" cy="112" r="15" fill="#fff"/><circle cx="222" cy="112" r="11" fill="#fff"/><circle cx="182" cy="115" r="5" fill="#2b1027"/><circle cx="220" cy="109" r="4" fill="#2b1027"/>',
    mouth: '<path d="M184 146q6-9 12 0t12 0 12 0"/>',
    x: '<g fill="#fff"><path d="M40 92l34-8 8 34-34 8z"/><path d="M92 40l30 10-10 30-30-10z"/><path d="M296 50l34 6-6 34-34-6z"/><path d="M322 112l32-14 14 32-32 14z"/></g><g stroke-width="4"><path d="M54 98l12 14M68 96l-14 18"/><path d="M95 54l12 4M91 65l12 4"/><path d="M304 62l14 14M319 62l-14 14"/><path d="M337 128l14-6"/></g>',
  },
};

/** The inside of the portrait's `<svg viewBox="0 0 400 230">`. */
export function bossArt(type: BossType): string {
  const p = LOOKS[type];
  return `<g stroke="#2b1027" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"><g opacity="${p.o||1}"><path d="M96 236q4-58 74-62h60q70 4 74 62z" fill="#3b4b8f"/><path d="M176 172l24 30 24-30z" fill="#fff"/><path d="M200 200l-9 10 9 26 9-26z" fill="#e5264b"/><path d="M146 96q0-44 54-44t54 44v24q0 54-54 54t-54-54z" fill="#ffd9b8"/>${p.hair}${p.eyes}${p.mouth}</g>${p.x}</g>`;
}
