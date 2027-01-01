import React from "react";
import styles from "../AssistantPanel.module.css";
import { listAt, startsList, type ItemList } from "./reply-lists";
import { tableAt, type Align } from "./reply-tables";

/**
 * The reply's markdown: a bounded, original renderer for the subset a
 * reply uses, beside the fence segmentation `proposals.ts` already does.
 * By its spelling: one to three leading hashes and a space for a heading;
 * paired double asterisks for bold, single for italics, single backticks
 * for inline code; a leading hyphen or asterisk and a space for an
 * unordered item, a leading number with a dot or parenthesis and a space
 * for an ordered one, further in for a list within an item
 * (reply-lists.ts); rows between bars under a row of headings and one of
 * dashes for a table (reply-tables.ts); bracketed text followed by a
 * parenthesised absolute http or https address for a link. A backslash
 * before a punctuation character keeps it literal. Inline forms nest
 * inside blocks; of the blocks, only lists nest.
 *
 * Everything else stays literal, whole: a blockquote line, or a row
 * between bars that is part of no table,
 * keeps every source character with nothing inside it parsed; an image,
 * a reference link, an unpaired delimiter and raw HTML stay the text they
 * were. Model text contributes only a link's destination, checked here
 * before any anchor exists; React escapes every text node and no raw
 * HTML sink exists in this module. An inline form is literal until its
 * closing delimiter has arrived, so a streamed prefix renders honestly.
 */

export type InlineNode =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: InlineNode[] }
  | { kind: "em"; children: InlineNode[] }
  | { kind: "link"; href: string; children: InlineNode[] };

export type Block =
  | { kind: "paragraph"; children: InlineNode[] }
  | { kind: "heading"; level: 1 | 2 | 3; children: InlineNode[] }
  | ListBlock
  | { kind: "table"; align: Align[]; head: InlineNode[][]; rows: InlineNode[][][] }
  /** An unsupported block construct, kept as its exact source lines. */
  | { kind: "literal"; text: string };

export interface ListBlock { kind: "list"; ordered: boolean; start: number; items: { children: InlineNode[]; lists: ListBlock[] }[] }

const HEADING = /^(#{1,3}) +(.*)$/;
/** A row of no table or a blockquote line: kept whole, nothing inside parsed. */
const LITERAL_BLOCK = /^ {0,3}(\||>)/;
const ASCII_PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

/** Only an absolute http or https destination becomes a link; anything
 * else (a script, data or vbscript scheme, a relative path, a bare word)
 * yields no anchor and the construct stays literal. */
export function safeLinkHref(raw: string): string | null {
  if (!/^https?:\/\/[^\s<>()]+$/i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return raw;
  } catch {
    return null;
  }
}

/** The closing delimiter's index at or after `from`, or -1. Asterisks
 * are read as runs: a run of one is an italics delimiter, a run of two a
 * bold one, and a longer run closes both, the bold with its first two
 * stars where it opened inside italics (`*a **b***`) and the italics with
 * the last star where it opened inside bold (`**a *b***`). A run of the
 * other kind is a nested span's, skipped whole. */
function closing(text: string, delimiter: "*" | "**", from: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] === "\\") { index += 2; continue; }
    if (text[index] !== "*") { index += 1; continue; }
    let run = 1;
    while (text[index + run] === "*") run += 1;
    if (delimiter === "*") {
      if (run === 1) return index;
      if (run >= 3) return index + run - 1;
    } else {
      if (run === 2) return index;
      if (run >= 3) return index + run - 2;
    }
    index += run;
  }
  return -1;
}

/** A raw HTML tag or comment at `from`: kept whole, nothing inside parsed. */
const HTML_SPAN = /^<(?:!--[\s\S]*?--|\/?[a-zA-Z][^<>]*)>/;

const MAX_DEPTH = 4;

export function parseInline(text: string, depth = 0): InlineNode[] {
  const nodes: InlineNode[] = [];
  let literal = "";
  const flush = () => { if (literal) { nodes.push({ kind: "text", text: literal }); literal = ""; } };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length && ASCII_PUNCTUATION.test(text[i + 1])) {
      literal += text[i + 1]; i += 2; continue;
    }
    if (ch === "<") {
      // Raw HTML is text, opaque: its contents never re-enter the parser
      // (the rule's exact-literal rule).
      const span = HTML_SPAN.exec(text.slice(i));
      if (span) { literal += span[0]; i += span[0].length; continue; }
      literal += ch; i += 1; continue;
    }
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) { flush(); nodes.push({ kind: "code", text: text.slice(i + 1, end) }); i = end + 1; continue; }
      literal += ch; i += 1; continue;
    }
    if (text.startsWith("**", i) && depth < MAX_DEPTH) {
      const end = closing(text, "**", i + 2);
      const inner = end > i + 2 ? text.slice(i + 2, end) : "";
      if (inner && !/^\s/.test(inner) && !/\s$/.test(inner)) { flush(); nodes.push({ kind: "strong", children: parseInline(inner, depth + 1) }); i = end + 2; continue; }
      literal += "**"; i += 2; continue;
    }
    if (ch === "*" && depth < MAX_DEPTH) {
      const end = closing(text, "*", i + 1);
      const inner = end > i + 1 ? text.slice(i + 1, end) : "";
      if (inner && !/^\s/.test(inner) && !/\s$/.test(inner) && !inner.includes("\n") && !/^\*/.test(inner)) { flush(); nodes.push({ kind: "em", children: parseInline(inner, depth + 1) }); i = end + 1; continue; }
      literal += ch; i += 1; continue;
    }
    if (ch === "!" && text[i + 1] === "[") {
      // An image in markdown's spelling: the whole construct stays as typed.
      const image = linkSpan(text, i + 1);
      if (image) { literal += text.slice(i, image.end); i = image.end; continue; }
      literal += ch; i += 1; continue;
    }
    if (ch === "[" && depth < MAX_DEPTH) {
      const span = linkSpan(text, i);
      if (span) {
        const href = safeLinkHref(span.destination);
        if (href) { flush(); nodes.push({ kind: "link", href, children: parseInline(span.label, depth + 1) }); }
        else literal += text.slice(i, span.end);
        i = span.end; continue;
      }
      const reference = referenceSpan(text, i);
      if (reference) { literal += text.slice(i, reference); i = reference; continue; }
      literal += ch; i += 1; continue;
    }
    literal += ch; i += 1;
  }
  flush();
  return nodes;
}

/** `[label](destination)` at `from`, or null while it has not closed. */
function linkSpan(text: string, from: number): { label: string; destination: string; end: number } | null {
  if (text[from] !== "[") return null;
  const close = text.indexOf("]", from + 1);
  if (close < 0 || text[close + 1] !== "(") return null;
  const end = text.indexOf(")", close + 2);
  if (end < 0) return null;
  const label = text.slice(from + 1, close);
  const destination = text.slice(close + 2, end).trim();
  if (label.includes("[") || label.includes("\n")) return null;
  return { label, destination, end: end + 1 };
}

/** `[label][ref]`, kept whole as source characters. */
function referenceSpan(text: string, from: number): number | null {
  const close = text.indexOf("]", from + 1);
  if (close < 0 || text[close + 1] !== "[") return null;
  const end = text.indexOf("]", close + 2);
  if (end < 0) return null;
  return end + 1;
}

const listBlock = ({ ordered, start, items }: ItemList): ListBlock =>
  ({ kind: "list", ordered, start, items: items.map((item) => ({ children: parseInline(item.text), lists: item.lists.map(listBlock) })) });

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") { i += 1; continue; }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ kind: "heading", level: heading[1].length as 1 | 2 | 3, children: parseInline(heading[2]) }); i += 1; continue; }
    const rows = tableAt(lines, i);
    if (rows) {
      const { align, head, rows: body } = rows.table;
      blocks.push({ kind: "table", align, head: head.map((cell) => parseInline(cell)), rows: body.map((row) => row.map((cell) => parseInline(cell))) });
      i = rows.next;
      continue;
    }
    if (LITERAL_BLOCK.test(line)) {
      const kept: string[] = [];
      while (i < lines.length && LITERAL_BLOCK.test(lines[i]) && !(kept.length > 0 && tableAt(lines, i))) kept.push(lines[i++]);
      blocks.push({ kind: "literal", text: kept.join("\n") });
      continue;
    }
    if (startsList(line)) {
      const { list, next } = listAt(lines, i);
      blocks.push(listBlock(list));
      i = next;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !HEADING.test(lines[i]) && !startsList(lines[i]) && !LITERAL_BLOCK.test(lines[i]) && !(para.length > 0 && tableAt(lines, i))) para.push(lines[i++]);
    blocks.push({ kind: "paragraph", children: parseInline(para.join(" ")) });
  }
  return blocks;
}

function renderInline(nodes: InlineNode[]): React.ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text": return node.text;
      case "code": return <code key={index}>{node.text}</code>;
      case "strong": return <strong key={index}>{renderInline(node.children)}</strong>;
      case "em": return <em key={index}>{renderInline(node.children)}</em>;
      case "link": return <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">{renderInline(node.children)}</a>;
    }
  });
}

function renderList({ ordered, start, items }: ListBlock, key: number, mark: React.ReactNode): React.ReactNode {
  const drawn = items.map(({ children, lists }, at) => {
    const last = at === items.length - 1 ? mark : null;
    return (
      <li key={at}>
        {renderInline(children)}{lists.length === 0 ? last : null}
        {lists.map((list, inner) => renderList(list, inner, inner === lists.length - 1 ? last : null))}
      </li>
    );
  });
  return ordered ? <ol key={key} start={start === 1 ? undefined : start}>{drawn}</ol> : <ul key={key}>{drawn}</ul>;
}

/** The prose of a reply as elements. With `caret`, the reference's
 * streaming caret sits inline at the end of the last block. */
export function ReplyProse({ text, caret = false }: { text: string; caret?: boolean }) {
  const blocks = parseBlocks(text);
  const mark = caret ? <span className={styles.caret} data-caret aria-hidden /> : null;
  return (
    <>
      {blocks.map((block, index) => {
        const last = index === blocks.length - 1 ? mark : null;
        switch (block.kind) {
          case "heading": return <h4 key={index} data-level={block.level}>{renderInline(block.children)}{last}</h4>;
          case "paragraph": return <p key={index}>{renderInline(block.children)}{last}</p>;
          case "literal": return <p key={index} className={styles.literal} data-literal>{block.text}{last}</p>;
          case "list": return renderList(block, index, last);
          // Wider than the pane, it moves by itself, and by the arrow keys.
          case "table": return (
            <div key={index} className={styles.table} data-table role="group" aria-label="Table" tabIndex={0}>
              <table>
                <thead><tr>{block.head.map((cell, at) => <th key={at} scope="col" data-align={block.align[at] ?? undefined}>{renderInline(cell)}</th>)}</tr></thead>
                <tbody>{block.rows.map((row, line) => (
                  <tr key={line}>{row.map((cell, at) => <td key={at} data-align={block.align[at] ?? undefined}>{renderInline(cell)}</td>)}</tr>
                ))}</tbody>
              </table>
              {last}
            </div>
          );
        }
      })}
      {blocks.length === 0 ? mark : null}
    </>
  );
}
