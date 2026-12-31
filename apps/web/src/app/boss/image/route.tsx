import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { bossArt } from "@/lib/boss-art";
import { BEST_HABITS, BOSS_TYPES, WORST_HABITS, SHOWN_IN_PICTURE, bossNumbers, bossReasons, readBoss } from "@/lib/boss";
import { instanceUrl } from "@/lib/instance-url";

// The badge a link describes, as a picture with its own numbers on it: 1200×630
// for the preview X and LinkedIn show, 1080×1350 (shape=post) to save and post.
// It takes the same parameters as /boss and draws nothing that page would not.

const LIME = "#e5ff6e"; // The theme's --primary, which a picture cannot read.
const PINK = "#ff9ec4";
const INK = "#2b1027";
const PAPER = "#fffdf8";

const font = (weight: 400 | 800) => readFile(join(process.cwd(), `src/app/fonts/gabarito-latin-${weight}.ttf`));

export async function GET(request: Request) {
  // As people type it: this instance's own address, without the scheme.
  const host = (await instanceUrl()).replace(/^https?:\/\//, "");
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const result = readBoss(params);
  if (!result) return new Response("No such badge", { status: 404 });
  const post = params.shape === "post";
  const [regular, bold, logo] = await Promise.all([font(400), font(800), readFile(join(process.cwd(), "public/markbase-logo.png"))]);

  const boss = BOSS_TYPES[result.type];
  const numbers = bossNumbers(result).slice(0, SHOWN_IN_PICTURE);
  const reasons = bossReasons(result).slice(0, post ? 3 : 2);
  const habits = [
    result.best && { label: "Best habit", words: BEST_HABITS[result.best] },
    result.worst && { label: "Worst habit", words: WORST_HABITS[result.worst] },
  ].filter((h) => !!h);
  const art = `data:image/svg+xml;base64,${Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 400 230">${bossArt(result.type)}</svg>`,
  ).toString("base64")}`;

  const text = (
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, padding: post ? "24px 48px 28px" : "16px 36px" }}>
      <div style={{ fontSize: post ? 80 : 54, fontWeight: 800, lineHeight: 1.02 }}>{boss.name}</div>
      <div style={{ fontSize: post ? 36 : 24, lineHeight: 1.25, marginTop: post ? 12 : 8 }}>{boss.joke}</div>
      {reasons.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", marginTop: post ? 24 : 14 }}>
          <div style={{ fontSize: post ? 28 : 21 }}>What gave it away</div>
          {reasons.map((r) => (
            <div key={r.key} style={{ display: "flex", fontSize: post ? 36 : 25, fontWeight: 800, marginTop: post ? 4 : 0 }}>{`• ${r.words}`}</div>
          ))}
        </div>
      )}
      {post && reasons.length === 0 && habits.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", marginTop: 8 }}>
          {habits.map((h) => (
            <div key={h.label} style={{ display: "flex", fontSize: 32, marginTop: 6 }}>
              <div style={{ width: 190 }}>{h.label}</div>
              <div style={{ fontWeight: 800 }}>{h.words}</div>
            </div>
          ))}
        </div>
      )}
      {numbers.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", marginTop: post ? 24 : 12 }}>
          <div style={{ fontSize: post ? 28 : 21 }}>What we got done together</div>
          <div style={{ display: "flex", marginTop: 4 }}>
            {numbers.map((n) => (
              <div key={n.key} style={{ display: "flex", flexDirection: "column", width: post ? 280 : 176 }}>
                <div style={{ fontSize: post ? 60 : 36, fontWeight: 800, lineHeight: 1 }}>{n.value}</div>
                <div style={{ fontSize: post ? 28 : 19 }}>{n.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: "flex", marginTop: post ? 26 : 16 }}>
        <div style={{ background: LIME, borderRadius: 18, padding: "8px 18px", fontWeight: 800, fontSize: post ? 46 : 32 }}>What kind of AI boss are you?</div>
      </div>
      <div style={{ fontSize: post ? 34 : 23, marginTop: post ? 14 : 12 }}>Tell your AI and share the result:</div>
      <div style={{ fontSize: post ? 44 : 31, fontWeight: 800, lineHeight: 1.1 }}>{`Read ${host}/boss/prompt`}</div>
      <div style={{ display: "flex", alignItems: "center", marginTop: post ? 16 : 12, fontSize: post ? 32 : 22 }}>
        <div style={{ marginRight: 10, fontWeight: 800 }}>Powered by</div>
        {/* eslint-disable-next-line @next/next/no-img-element -- drawn into the picture, not onto a page */}
        <img src={`data:image/png;base64,${logo.toString("base64")}`} alt="" width={post ? 42 : 28} height={post ? 42 : 28} />
        <div style={{ marginLeft: 10, fontWeight: 800 }}>Markbase</div>
      </div>
    </div>
  );

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: PINK, color: INK, fontFamily: "Gabarito", position: "relative" }}>
        {post && <div style={{ position: "absolute", top: 0, left: 512, width: 56, height: 80, background: LIME, borderLeft: `4px solid ${INK}`, borderRight: `4px solid ${INK}` }} />}
        <div style={{ display: "flex", flexDirection: post ? "column" : "row", width: post ? 940 : 1110, height: post ? 1200 : 540, marginTop: post ? 50 : 0, background: PAPER, borderRadius: 44, overflow: "hidden", boxShadow: "0 18px 0 #c95687" }}>
          {post && <div style={{ display: "flex", justifyContent: "center", padding: "22px 0" }}><div style={{ width: 170, height: 28, borderRadius: 14, background: PINK }} /></div>}
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", background: boss.color, width: post ? 940 : 510, height: post ? 370 : 540, flexShrink: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn into the picture, not onto a page */}
            <img src={art} alt="" width={post ? 643 : 510} height={post ? 370 : 293} />
          </div>
          {text}
        </div>
      </div>
    ),
    {
      width: post ? 1080 : 1200,
      height: post ? 1350 : 630,
      fonts: [
        { name: "Gabarito", data: regular, weight: 400 },
        { name: "Gabarito", data: bold, weight: 800 },
      ],
      headers: { "Cache-Control": "public, max-age=86400, s-maxage=604800" },
    },
  );
}
