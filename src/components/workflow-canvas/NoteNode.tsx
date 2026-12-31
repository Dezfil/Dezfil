"use client";

import { useEffect, useRef, useState, type ComponentProps, type FocusEvent } from "react";
import { NodeResizer, type NodeProps } from "@xyflow/react";
import { renderNoteBody } from "@/lib/note-markdown";
import { useNoteActions } from "./note-actions";
import { NOTE_MIN } from "./note-geometry";
import { clampNoteText, noteLength, NOTE_TEXT_MAX, readNoteText, writeNoteText } from "./note-text";
import { noteNodeId, type NoteFlowNode } from "./to-flow";
import { noteTitlePart } from "./typed-over";
import { NotSavedMark } from "../ui/StateCard";
import { takesBack } from "../ui/take-back";
import styles from "./NoteNode.module.css";

/**
 * A note on the canvas: a tinted box behind the graph with its label
 * strip and its markdown body; selected and not being edited, its eight
 * resize handles; editing, its title and its raw text in two fields in its
 * own box; an empty note is an empty box. The menu is
 * the canvas's overlay, and the keys are routed at the canvas, since the
 * library's wrapper holds the focus. The coordinator owns the notes and
 * their writes; this node only says what happened.
 */

const MARKDOWN = { headings: true, code: true, inertImages: true } as const;
/** What an empty note's editor shows: the
 * subset's shape, grey, never seeded into the text. */
const PLACEHOLDER = "## Heading\nYour text here, with *italic* or **bold** words.\n- a list item";

export function NoteNode({ id, data, selected, dragging }: NodeProps<NoteFlowNode>) {
  const { note, editing, locked } = data;
  const actions = useNoteActions();
  const { label, body } = readNoteText(note.text);
  return (
    <div
      className={styles.note}
      data-note
      data-note-id={note.id}
      data-color={note.color}
      data-sel={selected || undefined}
      data-editing={editing || undefined}
      data-drag={dragging || undefined}
      onDoubleClick={(e) => {
        if (editing) return;
        e.stopPropagation();
        actions.edit(note.id);
      }}
    >
      <NodeResizer
        nodeId={id}
        isVisible={selected && !editing && !locked}
        minWidth={NOTE_MIN.w}
        minHeight={NOTE_MIN.h}
        handleClassName={styles.handle}
        lineClassName={styles.line}
        onResizeEnd={(_e, p) => actions.resized(note.id, { x: p.x, y: p.y, w: p.width, h: p.height })}
      />
      {(label && !editing) || data.unsaved ? (
        <span className={styles.label} data-note-label>
          {!editing && label}{data.unsaved && <NotSavedMark className={styles.mark} />}
        </span>
      ) : null}
      {editing ? (
        <NoteEditor id={note.id} text={note.text} onCommit={(text, closedBy) => actions.commit(note.id, text, closedBy)} />
      ) : body.trim() ? (
        <div className={styles.body} data-note-body>
          {renderNoteBody(body, MARKDOWN)}
        </div>
      ) : null}
    </div>
  );
}

/** What the page asks of a field of the note's editor. */
interface Held {
  part: string;
  /** Another text stands in it than when the editor opened. */
  typed: boolean;
}
function TypedTitle({ part, typed, value, onChange, onBlur, onKeyDown, ...rest }: ComponentProps<"input"> & Held) {
  return <input {...rest} value={value} {...takesBack<HTMLInputElement>({ value, onChange, onBlur, onKeyDown }, { accepted: null, part, typed })} />;
}
function TypedNote({ part, typed, value, onChange, onBlur, onKeyDown, ...rest }: ComponentProps<"textarea"> & Held) {
  return <textarea {...rest} value={value} {...takesBack<HTMLTextAreaElement>({ value, onChange, onBlur, onKeyDown }, { accepted: null, part, typed })} />;
}

/** The title and the raw text in two fields in the note's own box: focus and
 * the caret at the text's end on open; Enter goes from the title to the text;
 * Escape and Ctrl/Cmd+Enter close it, and so does a focus that leaves both;
 * the canvas's keys and the node's drag never see the fields'. */
function NoteEditor({ id, text, onCommit }: { id: string; text: string; onCommit: (text: string, closedBy: "key" | "blur") => void }) {
  const [opened] = useState(() => { const { label, body } = readNoteText(text); return { title: label ?? "", body }; });
  const [title, setTitle] = useState(opened.title);
  const [body, setBody] = useState(opened.body);
  const ref = useRef<HTMLTextAreaElement>(null);
  const committed = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const commit = (closedBy: "key" | "blur") => {
    if (committed.current) return;
    committed.current = true;
    // Left as it was opened it changes nothing: the note may have another text by now.
    const untouched = title === opened.title && body === opened.body;
    onCommit(untouched ? text : clampNoteText(writeNoteText(text, title, body)), closedBy);
  };
  const leave = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.parentElement?.contains(e.relatedTarget)) commit("blur");
  };
  // The limit is the whole note's: what the title takes, the text has no more.
  // A title that no longer fits is not cut, it stays as it was and the line says why.
  const room = (withTitle: string) => NOTE_TEXT_MAX - noteLength(writeNoteText(text, withTitle, body));
  const left = room(title);
  const [refused, setRefused] = useState(false);
  return (
    <div
      className={`${styles.editWrap} nodrag nopan nowheel`}
      data-note-editor
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          commit("key");
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <TypedTitle
        part={noteTitlePart(id)}
        typed={title !== opened.title}
        className={styles.editTitle}
        aria-label="Note title"
        placeholder="Title"
        data-note-title={id}
        value={title}
        spellCheck={false}
        onChange={(e) => {
          const fits = room(e.target.value) >= 0;
          setRefused(!fits);
          if (fits) setTitle(e.target.value);
        }}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          ref.current?.focus();
        }}
      />
      <TypedNote
        ref={ref}
        part={noteNodeId(id)}
        typed={body !== opened.body}
        className={styles.edit}
        aria-label="Note text"
        placeholder={PLACEHOLDER}
        data-note-field={id}
        value={body}
        maxLength={Math.max(0, body.length + left)}
        spellCheck={false}
        onChange={(e) => {
          setRefused(false);
          setBody(e.target.value);
        }}
        onBlur={leave}
      />
      {refused || left <= 0 ? (
        <span className={styles.limit} role="status" data-note-limit>
          At the limit of 4,000 characters
        </span>
      ) : null}
    </div>
  );
}
