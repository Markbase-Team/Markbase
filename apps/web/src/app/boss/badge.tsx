import { bossArt } from "@/lib/boss-art";
import { BEST_HABITS, BOSS_TYPES, WORST_HABITS, bossJoke, bossNumbers, type BossResult } from "@/lib/boss";
import styles from "./boss.module.css";

/** The staff badge: the boss, the line about them, and what the link says of how they work. */
export function BossBadge({ result }: { result: BossResult }) {
  const boss = BOSS_TYPES[result.type];
  const numbers = bossNumbers(result);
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
          <p className={styles.joke}>{bossJoke(result)}</p>
          {numbers.length > 0 && (
            <dl className={styles.nums} style={{ gridTemplateColumns: `repeat(${numbers.length === 4 ? 4 : 3}, minmax(0, 1fr))` }}>
              {numbers.map(({ key, label, value }) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {(result.best || result.worst) && (
            <dl className={styles.habits}>
              {result.best && <div><dt>Best habit</dt><dd>{BEST_HABITS[result.best]}</dd></div>}
              {result.worst && <div><dt>Worst habit</dt><dd>{WORST_HABITS[result.worst]}</dd></div>}
            </dl>
          )}
          <p className={styles.foot}>What kind of AI boss are you?</p>
        </div>
      </div>
    </>
  );
}
