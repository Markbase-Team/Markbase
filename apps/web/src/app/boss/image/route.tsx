import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { bossArt } from "@/lib/boss-art";
import { ASK, BOSS_TYPES, QUESTION, SHOWN_IN_PICTURE, STAR, bossNumbers, bossRarity, bossTalk, readBoss } from "@/lib/boss";
import { instanceUrl } from "@/lib/instance-url";

// The badge a link describes, as a picture with its own numbers on it: 1200×630
// for the preview X and LinkedIn show, 1080×1350 (shape=post) to save and post,
// and 1080×1920 (shape=story) for an Instagram Story.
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
  const story = params.shape === "story";
  const post = story || params.shape === "post";
  const [regular, bold, logo] = await Promise.all([font(400), font(800), readFile(join(process.cwd(), "public/markbase-logo.png"))]);

  const boss = BOSS_TYPES[result.type];
  const numbers = bossNumbers(result).slice(0, SHOWN_IN_PICTURE);
  // A number on its own reads as one line, across the badge.
  const alone = numbers.length === 1;
  const talk = bossTalk(result);
  const rarity = bossRarity(result.type);
  // Quotes of a line each stand large; longer ones have to share the room.
  const long = Math.max(...[talk.me, talk.ai].map((words) => Buffer.byteLength(words))) > (post ? 30 : 26);
  const art = `data:image/svg+xml;base64,${Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 400 230">${bossArt(result.type)}</svg>`,
  ).toString("base64")}`;

  // The question is what makes someone stop: a lime band across the whole badge,
  // larger than anything else on it.
  const question = (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", flexShrink: 0, background: LIME, width: "100%", height: post ? 312 : 134, paddingBottom: post ? 12 : 0, fontWeight: 800, fontSize: post ? 96 : 70, lineHeight: 1 }}>
      {post && <div style={{ width: 170, height: 28, borderRadius: 14, background: PINK, marginBottom: 10 }} />}
      <div style={{ fontSize: post ? 50 : 36, marginBottom: post ? 4 : 2 }}>{ASK}</div>
      {post ? ["What kind of", "AI boss are you?"].map((line) => <div key={line}>{line}</div>) : QUESTION}
    </div>
  );
  const portrait = (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", background: boss.color, width: post ? 940 : 510, height: post ? 392 : 406, flexShrink: 0, paddingTop: post ? 16 : 26 }}>
      <div style={{ fontSize: post ? 72 : 52, fontWeight: 800, lineHeight: 1.05 }}>{boss.name}</div>
      <div style={{ display: "flex", alignItems: "center", background: INK, color: "#fff", borderRadius: 99, padding: post ? "5px 22px" : "4px 17px", fontSize: post ? 30 : 23, fontWeight: 800 }}>
        {Array.from({ length: rarity.stars }, (_, i) => (
          <svg key={i} width={post ? 28 : 21} height={post ? 28 : 21} viewBox="0 0 20 20" style={{ marginRight: i + 1 === rarity.stars ? 9 : 3 }}><path d={STAR} fill={LIME} /></svg>
        ))}
        {rarity.words}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- drawn into the picture, not onto a page */}
      <img src={art} alt="" width={post ? 418 : 470} height={post ? 240 : 270} />
    </div>
  );
  const text = (
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1, padding: post ? "24px 48px 30px" : "26px 40px 24px" }}>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {[{ who: "Me", says: talk.me }, { who: "My AI", says: talk.ai }].map((line) => (
          <div key={line.who} style={{ display: "flex", alignItems: long ? "flex-start" : "baseline", marginTop: long ? 8 : 4 }}>
            <div style={{ width: post ? 130 : 86, fontSize: post ? 34 : 24 }}>{line.who}</div>
            <div style={{ fontSize: long ? (post ? 40 : 26) : post ? 46 : 31, fontWeight: 800, lineHeight: 1.2, flex: 1 }}>{`“${line.says}”`}</div>
          </div>
        ))}
      </div>
      {numbers.length > 0 && (
        <div style={{ display: "flex" }}>
          {numbers.map((n) => (
            <div key={n.key} style={alone ? { display: "flex", alignItems: "baseline" } : { display: "flex", flexDirection: "column", width: post ? 260 : 165, paddingRight: post ? 20 : 14 }}>
              <div style={{ fontSize: post ? 68 : 44, fontWeight: 800, lineHeight: 1 }}>{n.value}</div>
              <div style={alone ? { fontSize: post ? 46 : 31, marginLeft: post ? 18 : 12 } : { fontSize: post ? 30 : 22 }}>{n.label}</div>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: post ? 26 : 16, whiteSpace: "nowrap" }}>{`Tell your AI: “Read ${host}/boss/prompt and make my badge link”`}</div>
        <div style={{ display: "flex", alignItems: "center", marginTop: post ? 14 : 10, fontSize: post ? 22 : 15 }}>
          <div style={{ marginRight: 7 }}>Powered by</div>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn into the picture, not onto a page */}
          <img src={`data:image/png;base64,${logo.toString("base64")}`} alt="" width={post ? 28 : 19} height={post ? 28 : 19} />
          <div style={{ marginLeft: 7, fontWeight: 800 }}>Markbase</div>
        </div>
      </div>
    </div>
  );

  return new ImageResponse(
    (
      // A Story covers its top 250 and bottom 320 pixels with its own buttons, so
      // the badge stands between them, with room under it for a link sticker.
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: story ? "flex-start" : "center", justifyContent: "center", paddingTop: story ? 268 : 0, background: PINK, color: INK, fontFamily: "Gabarito", position: "relative" }}>
        {post && <div style={{ position: "absolute", top: 0, left: 512, width: 56, height: story ? 250 : 80, background: LIME, borderLeft: `4px solid ${INK}`, borderRight: `4px solid ${INK}` }} />}
        <div style={{ display: "flex", flexDirection: "column", width: post ? 940 : 1110, height: post ? 1200 : 540, marginTop: story ? 0 : post ? 50 : 0, background: PAPER, borderRadius: 44, overflow: "hidden", boxShadow: "0 18px 0 #c95687" }}>
          {question}
          <div style={{ display: "flex", flexDirection: post ? "column" : "row", flex: 1 }}>
            {portrait}
            {text}
          </div>
        </div>
      </div>
    ),
    {
      width: post ? 1080 : 1200,
      height: story ? 1920 : post ? 1350 : 630,
      fonts: [
        { name: "Gabarito", data: regular, weight: 400 },
        { name: "Gabarito", data: bold, weight: 800 },
      ],
      headers: { "Cache-Control": "public, max-age=86400, s-maxage=604800" },
    },
  );
}
