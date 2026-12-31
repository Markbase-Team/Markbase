import Link from "next/link";
import { bossArt } from "@/lib/boss-art";
import { BEST_HABITS, BOSS_TYPES, WORST_HABITS, bossNumbers, bossReasons, type BossResult } from "@/lib/boss";
import styles from "./boss.module.css";

/** The staff badge: the boss, the line about them, and what the link says of how they work. */
export function BossBadge({ result }: { result: BossResult }) {
  const boss = BOSS_TYPES[result.type];
  const numbers = bossNumbers(result);
  const reasons = bossReasons(result);
  return (
    <>
      <div className={styles.strap} />
      <div className={styles.card}>
        <div className={styles.slot} />
        <svg
          className={styles.face}
          style={{ background: boss.color }}
          viewBox="0 0 400 230"
          role="img"
          aria-label={`Cartoon portrait of ${boss.name}`}
          // Drawn from the fixed set in boss-art.ts, never from the link.
          dangerouslySetInnerHTML={{ __html: bossArt(result.type) }}
        />
        <div className={styles.text}>
          <h2 className={styles.name}>{boss.name}</h2>
          <p className={styles.joke}>{boss.joke}</p>
          {reasons.length > 0 && (
            <div className={styles.reasons}>
              <h3>What gave it away</h3>
              <ul>{reasons.map(({ key, words }) => <li key={key}>{words}</li>)}</ul>
            </div>
          )}
          {numbers.length > 0 && (
            <>
            <p className={styles.label}>What we got done together</p>
            <dl className={styles.nums} aria-label="Done together">
              {numbers.map(({ key, label, value }) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            </>
          )}
          {(result.best || result.worst) && (
            <dl className={styles.habits}>
              {result.best && <div><dt>Best habit</dt><dd>{BEST_HABITS[result.best]}</dd></div>}
              {result.worst && <div><dt>Worst habit</dt><dd>{WORST_HABITS[result.worst]}</dd></div>}
            </dl>
          )}
          <div className={styles.foot}>
            <p>What kind of AI boss are you?</p>
            <Link href="/" className={styles.powered}>
              Powered by
              {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo */}
              <img src="/markbase-logo.png" alt="" width={22} height={22} />
              Markbase
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
