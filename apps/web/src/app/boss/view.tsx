import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { ASK, BOSS_DETAILS, BOSS_TYPES, QUESTION, TITLE, bossImage, bossPost, bossPrompt, bossRarity, bossReasons, bossTalk, shortBossPrompt, type BossResult } from "@/lib/boss";
import { CHAT_AIS, CODING_AGENTS } from "@/lib/boss-agents";
import { isMine } from "@/lib/boss-tracking";
import { instanceUrl } from "@/lib/instance-url";
import { SITE_HEADLINE, pageMetadata } from "@/lib/seo";
import { BossBadge } from "./badge";
import styles from "./boss.module.css";
import { Copy, CopyAndOpen } from "./copy";

const gabarito = localFont({ src: "../fonts/gabarito-latin-wght.woff2", weight: "400 900" });

const SAMPLE: BossResult = { type: "changer", why: ["last-change", "new-direction"], counts: { finals: 23, uturns: 6, sessions: 412 } };

// A shared badge previews as its own boss. The canonical address is always
// /boss, so search engines keep one page and not one for each badge.
export function bossMetadata(result: BossResult | null, path = "/boss"): Metadata {
  const type = result?.type ?? SAMPLE.type;
  const title = result ? `I'm ${BOSS_TYPES[type].name} (${bossRarity(type).words}). ${TITLE}` : TITLE;
  const description = result ? `Me: “${bossTalk(result).me}” My AI: “${bossTalk(result).ai}”` : "Copy one prompt into your AI. It tells you what you are like to work for.";
  const image = { url: bossImage(result ?? SAMPLE, "card"), width: 1200, height: 630, alt: `A staff badge that says ${BOSS_TYPES[type].name}` };
  const base = pageMetadata({ path: "/boss", title, description });
  return {
    ...base,
    openGraph: { ...base.openGraph, ...(result ? { url: path } : {}), images: [image] },
    twitter: { ...base.twitter, images: [image] },
  };
}

/** The page of one shared badge at its own path, or with a sample when there is none. */
export async function BossView({ shared, path = "/boss" }: { shared: BossResult | null; path?: string }) {
  const site = await instanceUrl();
  const result = shared ?? SAMPLE;
  const boss = BOSS_TYPES[result.type];
  const details = BOSS_DETAILS[result.type];
  const link = `${site}${path}`;
  const prompt = bossPrompt(site);
  const mine = await isMine();
  /** What a button is called in the reports, or nothing when this browser is not counted. */
  const counts = (name: string) => (mine ? undefined : name);
  const openAi = (ai: (typeof CHAT_AIS)[number]) => (
    <CopyAndOpen key={ai.name} text={prompt} href={ai.href} counts={counts(ai.name)} className={`${styles.button} ${styles.small}`}>{ai.name}</CopyAndOpen>
  );
  const yours = (
    <section className={styles.yours}>
      <h2>How to get your own link</h2>
      <ol className={styles.steps}>
        <li>Copy the prompt.</li>
        <li>Paste it into the AI or agent you use most.</li>
        <li>It answers with your result and a link. Open the link.</li>
        <li>Markbase shows your badge and gives you your own short link. Share that.</li>
      </ol>
      <h3>Works with any AI or agent</h3>
      <p>If you can type to it, it works. Tap yours and the prompt is copied for you.</p>
      <div className={styles.ais}>
        {CHAT_AIS.map(openAi)}
        {CODING_AGENTS.map((agent) => (
          <Copy key={agent} text={prompt} counts={counts(agent)} className={`${styles.button} ${styles.small}`}>{agent}</Copy>
        ))}
        <Copy text={prompt} counts={counts("any other")} className={`${styles.button} ${styles.small} ${styles.any}`}>Any other AI or agent</Copy>
      </div>
      <details>
        <summary>A shorter way</summary>
        <p>If your AI can open web pages, this line is enough:</p>
        <p className={styles.line}>{shortBossPrompt(site)}</p>
        <Copy text={shortBossPrompt(site)} counts={counts("short line")} className={styles.button}>Copy the short line</Copy>
      </details>
      <details>
        <summary>Read the prompt first</summary>
        <pre className={styles.prompt}>{prompt}</pre>
      </details>
      <p className={styles.note}>Anyone with your link can see your badge. When you open it, Markbase keeps your type, two quotes, reasons and numbers, so that your link can be short. It keeps no name, and everything else stays in your chat.</p>
    </section>
  );
  const about = (
    <section className={styles.about}>
      <h2>What makes a {boss.name.replace("The ", "")}?</h2>
      <p>{details.about}</p>
      {shared && bossReasons(shared).length > 0 && (
        <>
          <h3>Seen in this one</h3>
          <ul className={styles.seen}>{bossReasons(shared).map(({ key, words }) => <li key={key}>{words}</li>)}</ul>
        </>
      )}
      <h3>How rare is it?</h3>
      <p>{bossRarity(result.type).words}. The game sets these odds for now. They are not a count of players.</p>
      <h3>What they’re good at</h3>
      <p>{details.strength}</p>
      <h3>What to try next</h3>
      <p>{details.tryThis}</p>
    </section>
  );
  const footer = (
    <footer>
      <p><Link href="/">Markbase</Link>: {SITE_HEADLINE}.</p>
      {/* Not a Link: Next would fetch the address ahead of a press, and that alone counts this browser again. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      {mine && <p>Runs in this browser are not counted. <a href="/boss/mine?off=1">Count them</a></p>}
    </footer>
  );

  // Someone's own link opens on the badge alone, as tall as the screen, so that
  // one screenshot holds all of it. Everything there is to read comes after.
  if (shared) {
    return (
      <div className={`${styles.page} ${gabarito.className}`}>
        <main className={styles.shared}>
          <section className={styles.screen} aria-label="Badge"><BossBadge result={shared} screen={`${site.replace(/^https?:\/\//, "")}/boss/prompt`} /></section>
          <Copy text={prompt} counts={counts("shared badge")} className={`${styles.button} ${styles.go}`}>Get yours: copy the prompt</Copy>
          <section className={styles.actions} aria-label="Share this badge">
            <span>Is this you? Markbase made this link for your badge:</span>
            <p className={styles.line}>{link.replace(/^https?:\/\//, "")}</p>
            <Copy text={link} className={styles.button}>Copy my link</Copy>
            <a className={styles.button} target="_blank" rel="noopener noreferrer" href={`https://x.com/intent/post?${new URLSearchParams({ text: bossPost(result, link) })}`}>Post on X</a>
            <a className={styles.button} target="_blank" rel="noopener noreferrer" href={`https://www.linkedin.com/sharing/share-offsite/?${new URLSearchParams({ url: link })}`}>LinkedIn</a>
            <a className={styles.button} href={bossImage(result, "post")} download={`${boss.name}.png`}>Save picture</a>
            <a className={styles.button} href={bossImage(result, "story")} download={`${boss.name} Story.png`}>Save for Story</a>
            <span className={styles.hint}>In a Story, add your link as a sticker under the badge.</span>
          </section>
          {yours}
          {about}
          {footer}
        </main>
      </div>
    );
  }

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
            <Copy text={prompt} counts={counts("top bar")} className={`${styles.button} ${styles.small}`}>Copy the prompt</Copy>
          </div>
          <h1><span className={styles.ask}>{ASK} </span>{QUESTION}</h1>
        </header>

        <section className={styles.badge} aria-label="Sample badge">
          <BossBadge result={result} />
          <Copy text={prompt} counts={counts("sample badge")} className={`${styles.button} ${styles.go} ${styles.first}`}>Copy the prompt</Copy>
          <p className={styles.note}>Paste it into any AI or agent. You get your own badge and link.</p>
          <p className={styles.note}>This one is a sample. Yours comes from your AI.</p>
        </section>

        {yours}

        <section className={styles.about}>
          <h2>Anyone can get a badge</h2>
          <h3>You chat with AI now and then</h3>
          <p>Work, school or dinner plans all count. You don’t need to write code.</p>
          <h3>Your AI doesn’t remember you</h3>
          <p>It asks you three quick questions and judges your answers.</p>
          <h3>You run agents all day</h3>
          <p>It goes through its logs and counts what it put up with. Your badge shows the numbers.</p>
        </section>

        {about}

        {footer}
      </main>
    </div>
  );
}
