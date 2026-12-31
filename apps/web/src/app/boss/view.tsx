import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { BOSS_DETAILS, BOSS_TYPES, SHOWN_IN_PICTURE, bossImage, bossNumbers, bossPrompt, bossTalk, shortBossPrompt, type BossResult } from "@/lib/boss";
import { CHAT_AIS, CODING_AGENTS } from "@/lib/boss-agents";
import { bossPath } from "@/lib/boss-code";
import { instanceUrl } from "@/lib/instance-url";
import { pageMetadata } from "@/lib/seo";
import { BossBadge } from "./badge";
import styles from "./boss.module.css";
import { Copy, CopyAndOpen } from "./copy";

const gabarito = localFont({ src: "../fonts/gabarito-latin-wght.woff2", weight: "400 900" });

const QUESTION = "What kind of AI boss are you?";
const SAMPLE: BossResult = { type: "changer", why: ["last-change", "new-direction"], counts: { sessions: 412, agents: 7, written: 58 } };

// A shared badge previews as its own boss. The canonical address is always
// /boss, so search engines keep one page and not one for each badge.
export function bossMetadata(result: BossResult | null): Metadata {
  const type = result?.type ?? SAMPLE.type;
  const title = result ? `I'm ${BOSS_TYPES[type].name}. ${QUESTION}` : QUESTION;
  const description = result ? `Me: “${bossTalk(result).me}” My AI: “${bossTalk(result).ai}”` : "Copy one prompt into your AI. It tells you what you are like to work for.";
  const image = { url: bossImage(result ?? SAMPLE, "card"), width: 1200, height: 630, alt: `A staff badge that says ${BOSS_TYPES[type].name}` };
  const base = pageMetadata({ path: "/boss", title, description });
  return {
    ...base,
    openGraph: { ...base.openGraph, ...(result ? { url: bossPath(result) } : {}), images: [image] },
    twitter: { ...base.twitter, images: [image] },
  };
}

/** The page of one shared badge, or with a sample when there is none. */
export async function BossView({ shared }: { shared: BossResult | null }) {
  const site = await instanceUrl();
  const result = shared ?? SAMPLE;
  const boss = BOSS_TYPES[result.type];
  const details = BOSS_DETAILS[result.type];
  const link = `${site}${bossPath(result)}`;
  const brag = bossNumbers(result).slice(0, SHOWN_IN_PICTURE).map((n) => `${n.value} ${n.label}`).join(", ");
  const said = result.quotes ? ` Me: “${result.quotes.me}” My AI: “${result.quotes.ai}”` : brag ? ` ${brag}.` : "";
  const post = `I'm ${boss.name}.${said} ${QUESTION} Copy the prompt, paste it into your AI, get your own:`;
  const prompt = bossPrompt(site);
  const openAi = (ai: (typeof CHAT_AIS)[number]) => (
    <CopyAndOpen key={ai.name} text={prompt} href={ai.href} className={`${styles.button} ${styles.small}`}>{ai.name}</CopyAndOpen>
  );
  return (
    <div className={`${styles.page} ${gabarito.className}`}>
      <main className={styles.main}>
        <header>
          <div className={styles.bar}>
            <Link href="/" className={styles.brand}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo */}
              <img src="/markbase-logo.png" alt="" width={28} height={28} />
              Markbase
            </Link>
            <Copy text={prompt} className={`${styles.button} ${styles.small}`}>Copy the prompt</Copy>
          </div>
          <h1>{QUESTION}</h1>
        </header>

        <section className={styles.badge} aria-label={shared ? "Badge" : "Sample badge"}>
          <BossBadge result={result} />
          <Copy text={prompt} className={`${styles.button} ${styles.go} ${styles.first}`}>{shared ? "Get yours: copy the prompt" : "Copy the prompt"}</Copy>
          <p className={styles.note}>Paste it into any AI: Claude, ChatGPT, Gemini, 豆包, Cursor. You get your own badge and link.</p>
          {shared ? (
            <div className={styles.actions}>
              <span>Is this you? Markbase made this link for your badge:</span>
              <p className={styles.line}>{link.replace(/^https?:\/\//, "")}</p>
              <Copy text={link} className={styles.button}>Copy my link</Copy>
              <a className={styles.button} target="_blank" rel="noopener noreferrer" href={`https://x.com/intent/post?${new URLSearchParams({ text: post, url: link })}`}>Post on X</a>
              <a className={styles.button} target="_blank" rel="noopener noreferrer" href={`https://www.linkedin.com/sharing/share-offsite/?${new URLSearchParams({ url: link })}`}>LinkedIn</a>
              <a className={styles.button} href={bossImage(result, "post")} download={`${boss.name}.png`}>Save picture</a>
              <a className={styles.button} href={bossImage(result, "story")} download={`${boss.name} Story.png`}>Save for Story</a>
              <span className={styles.hint}>In a Story, add your link as a sticker under the badge.</span>
            </div>
          ) : (
            <p className={styles.note}>This one is a sample. Yours comes from your AI.</p>
          )}
        </section>

        <section className={styles.yours}>
          <h2>How to get your own link</h2>
          <ol className={styles.steps}>
            <li>Copy the prompt.</li>
            <li>Paste it into the AI you use most.</li>
            <li>It answers with your result and a link. Open the link.</li>
            <li>Markbase shows your badge and gives you your own short link. Share that.</li>
          </ol>
          <h3>Tap your AI. The prompt is copied for you.</h3>
          <div className={styles.ais}>{CHAT_AIS.slice(0, 4).map(openAi)}</div>
          <details>
            <summary>More AIs and agents</summary>
            <div className={styles.ais}>{CHAT_AIS.slice(4).map(openAi)}</div>
            <p><strong>Agents:</strong> paste it into {CODING_AGENTS.join(", ")}, or any other. These can count the most.</p>
            <p><strong>Not on the list?</strong> It’s plain text, so paste it into any AI you can chat with.</p>
            <p>If your AI can open web pages, this line is enough:</p>
            <p className={styles.line}>{shortBossPrompt(site)}</p>
            <Copy text={shortBossPrompt(site)} className={styles.button}>Copy the short line</Copy>
          </details>
          <details>
            <summary>Read the prompt first</summary>
            <pre className={styles.prompt}>{prompt}</pre>
          </details>
          <p className={styles.note}>Anyone with your link can see your badge. The link holds your type, two quotes, reasons and numbers. Everything else stays in your chat.</p>
        </section>

        <section className={styles.about}>
          <h2>Anyone can get a badge</h2>
          <h3>You chat with AI now and then</h3>
          <p>Work, school or dinner plans all count. You don’t need to write code.</p>
          <h3>Your AI doesn’t remember you</h3>
          <p>It asks you three quick questions and judges your answers.</p>
          <h3>You run agents all day</h3>
          <p>It adds up what you got done together, and your badge shows the numbers.</p>
        </section>

        <section className={styles.about}>
          <h2>What makes a {boss.name.replace("The ", "")}?</h2>
          <p>{details.about}</p>
          <h3>What they’re good at</h3>
          <p>{details.strength}</p>
          <h3>What to try next</h3>
          <p>{details.tryThis}</p>
        </section>

        <footer>
          <p><Link href="/">Markbase</Link> is where your notes stay right for you and your AI.</p>
        </footer>
      </main>
    </div>
  );
}
