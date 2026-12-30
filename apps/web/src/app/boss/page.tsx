import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { instanceUrl } from "@/lib/instance-url";
import { BOSS_DETAILS, BOSS_TYPES, bossImage, bossJoke, bossNumbers, bossPath, bossPrompt, readBoss, type BossParams, type BossResult } from "@/lib/boss";
import { pageMetadata } from "@/lib/seo";
import { BossBadge } from "./badge";
import styles from "./boss.module.css";
import { Copy } from "./copy";

const gabarito = localFont({ src: "../fonts/gabarito-latin-wght.woff2", weight: "400 900" });

const QUESTION = "What kind of AI boss are you?";
const SAMPLE: BossResult = { type: "mixed", why: ["new-direction", "ask-dont-ask"], best: "goals", worst: "changes-mind", counts: { sessions: 412, agents: 7, prs: 96, written: 58 } };

type Props = { searchParams: Promise<BossParams> };

// A shared badge previews as its own boss. The canonical address is always
// /boss, so search engines keep one page and not one for each badge.
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const result = readBoss(await searchParams);
  const type = result?.type ?? SAMPLE.type;
  const title = result ? `I'm ${BOSS_TYPES[type].name}. ${QUESTION}` : QUESTION;
  const description = result ? bossJoke(result) : "Copy one prompt into your AI. It tells you what you are like to work for.";
  const image = { url: bossImage(result ?? SAMPLE, "card"), width: 1200, height: 630, alt: `A staff badge that says ${BOSS_TYPES[type].name}` };
  const base = pageMetadata({ path: "/boss", title, description });
  return {
    ...base,
    openGraph: { ...base.openGraph, ...(result ? { url: bossPath(result) } : {}), images: [image] },
    twitter: { ...base.twitter, images: [image] },
  };
}

export default async function BossPage({ searchParams }: Props) {
  const [params, site] = await Promise.all([searchParams, instanceUrl()]);
  const shared = readBoss(params);
  const result = shared ?? SAMPLE;
  const boss = BOSS_TYPES[result.type];
  const details = BOSS_DETAILS[result.type];
  const link = `${site}${bossPath(result)}`;
  const brag = bossNumbers(result).slice(0, 4).map((n) => `${n.value} ${n.label}`).join(", ");
  const post = `I'm ${boss.name}.${brag ? ` ${brag}.` : ""} ${QUESTION}`;
  const prompt = bossPrompt(site);
  return (
    <div className={`${styles.page} ${gabarito.className}`}>
      <main className={styles.main}>
        <header>
          <h1>{QUESTION}</h1>
          <p>Copy one prompt into your AI. It tells you what you are like to work for, and what you got done together.</p>
        </header>

        <section className={styles.badge} aria-label={shared ? "Badge" : "Sample badge"}>
          <BossBadge result={result} />
          {shared ? (
            <div className={styles.actions}>
              <Copy text={link} className={styles.button}>Copy link</Copy>
              <a className={styles.button} href={bossImage(result, "post")} download={`${boss.name}.png`}>Save picture</a>
              <a className={styles.button} target="_blank" rel="noopener noreferrer" href={`https://x.com/intent/post?${new URLSearchParams({ text: post, url: link })}`}>Post on X</a>
              <a className={styles.button} target="_blank" rel="noopener noreferrer" href={`https://www.linkedin.com/sharing/share-offsite/?${new URLSearchParams({ url: link })}`}>LinkedIn</a>
            </div>
          ) : (
            <p className={styles.note} style={{ marginTop: 26 }}>This one is a sample. Yours comes from your AI.</p>
          )}
        </section>

        <section className={styles.about}>
          <h2>What makes a {boss.name.replace("The ", "")}?</h2>
          <p>{details.about}</p>
          <h3>What they’re good at</h3>
          <p>{details.strength}</p>
          <h3>What to try next</h3>
          <p>{details.tryThis}</p>
        </section>

        <section className={styles.yours}>
          <h2>{shared ? "What’s yours?" : "Get your badge"}</h2>
          <Copy text={prompt} className={`${styles.button} ${styles.go}`}>Copy the prompt</Copy>
          <div className={styles.links}>
            <span>Then paste it in</span>
            <a href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Claude</a>
            <a href="https://grok.com" target="_blank" rel="noopener noreferrer">Grok</a>
            <a href="https://chatgpt.com" target="_blank" rel="noopener noreferrer">ChatGPT</a>
          </div>
          <details>
            <summary>Read the prompt first</summary>
            <pre className={styles.prompt}>{prompt}</pre>
          </details>
          <p className={styles.note}>Your AI ends with a link to your badge. Anyone with the link can see it. It holds your type, reasons, habits and numbers. The examples behind them stay in your chat.</p>
        </section>

        <footer>
          <p><Link href="/">Markbase</Link> is where your notes stay right for you and your AI.</p>
        </footer>
      </main>
    </div>
  );
}
