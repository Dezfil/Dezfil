import styles from "./NamedSentence.module.css";

/** A sentence with a name in the place of `{name}`. A very long name is cut
 * there and read whole in its hint; it is always whole in the text. */
export function NamedSentence({ sentence, name }: { sentence: string; name: string }) {
  const [before, ...after] = sentence.split("{name}");
  if (after.length === 0) return <>{before}</>;
  return (
    <>
      {before}
      <span className={styles.name} {...(name.length > SHOWN_WHOLE ? { "data-hint": name, "data-hint-always": "" } : {})}>{name}</span>
      {after.join(name)}
    </>
  );
}

/** Letters that fit beside a sentence on a narrow screen; the style cuts at
 * the same measure. */
const SHOWN_WHOLE = 32;
