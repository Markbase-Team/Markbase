import Link from "next/link";
import { bossArt } from "@/lib/boss-art";
import { BOSS_TYPES, bossNumbers, bossReasons, bossTalk, type BossResult } from "@/lib/boss";
import styles from "./boss.module.css";

/** The staff badge: the boss, the line about them, and what the link says of how they work. */
export function BossBadge({ result }: { result: BossResult }) {
  const boss = BOSS_TYPES[result.type];
  const numbers = bossNumbers(result);
  const reasons = bossReasons(result);
  const talk = bossTalk(result);
  return (
    <>
      <div className={styles.strap} />
      <div className={styles.card}>
        <div className={styles.slot} />
        <div className={styles.portrait} style={{ background: boss.color }}>
          <h2 className={styles.name}>{boss.name}</h2>
          <svg
            className={styles.face}
            viewBox="0 0 400 230"
            role="img"
            aria-label={`Cartoon portrait of ${boss.name}`}
            // Drawn from the fixed set in boss-art.ts, never from the link.
            dangerouslySetInnerHTML={{ __html: bossArt(result.type) }}
          />
        </div>
        <div className={styles.text}>
          <dl className={styles.talk}>
            <div><dt>Me</dt><dd>“{talk.me}”</dd></div>
            <div><dt>My AI</dt><dd>“{talk.ai}”</dd></div>
          </dl>
          {reasons.length > 0 && (
            <div className={styles.reasons}>
              <h3>Why I got this</h3>
              <ul>{reasons.map(({ key, words }) => <li key={key}>{words}</li>)}</ul>
            </div>
          )}
          {numbers.length > 0 && (
            <dl className={styles.nums} aria-label="Done together">
              {numbers.map(({ key, label, value }) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className={styles.foot}>
            <Link href="/" className={styles.powered}>
              Powered by
              {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo */}
              <img src="/markbase-logo.png" alt="" width={18} height={18} />
              <strong>Markbase</strong>
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
