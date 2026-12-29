import styles from "./NamedSentence.module.css";

/** A sentence with a name in the place of `{name}`. A very long name is cut
 * there and read whole in its hint; it is always whole in the text. A person
 * is spoken of by their first name, and `whole` gives the rest. */
export function NamedSentence({ sentence, name, whole = name }: { sentence: string; name: string; whole?: string }) {
  const [before, ...after] = sentence.split("{name}");
  if (after.length === 0) return <>{before}</>;
  return (
    <>
      {before}
      <span className={styles.name} {...(name.length > SHOWN_WHOLE || whole !== name ? { "data-hint": whole, "data-hint-always": "" } : {})}>{name}</span>
      {after.join(name)}
    </>
  );
}

/** Letters that fit beside a sentence on a narrow screen; the style cuts at
 * the same measure. */
const SHOWN_WHOLE = 32;
