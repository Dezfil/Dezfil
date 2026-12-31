import type { ChangeEvent, FocusEvent, KeyboardEvent } from "react";

/**
 * One rule for Escape in a field: what was typed goes, the value that was
 * accepted last comes back, and nothing else closes. With nothing typed the
 * key is not the field's, and closes the innermost window or panel.
 *
 * Only the place knows when a value is accepted. One that saves what is typed
 * as the field is left says as `accepted` what it sent last, also while that
 * is on its way: the person has left the field with it. Once the server has
 * refused it, that is the value from before. One that saves while it is typed
 * in says the value that was stored last. A form that keeps what
 * is typed for a button of its own says none: there it is what stood in the
 * field before the first letter since it was entered. No key accepts
 * anything by itself, Enter neither.
 *
 * The old value goes through the field's own `onChange`, as if it had been
 * typed, so what the map draws from it goes back too, and leaving the field
 * afterwards finds nothing to save. A list the field has open closes first:
 * its own key handler runs before this one and takes the key.
 */
export interface TakesBack {
  /**
   * The value that was accepted last; nothing (`""`) for a search.
   *
   * `null`: Escape is not this field's. A query or a message keeps its text
   * while its window is closed; a search in an open list closes with it.
   */
  accepted?: string | null;
  /** What the field is a part of, where typing in it changes the other parts
   * too: the two ends of a range, a list whose boxes move up. Escape gives
   * all of it back. */
  whole?: Whole;
  /** How the place puts the old value back, where typing it would leave
   * something changed: a name that follows a choice until it is typed. */
  onTakeBack?: (old: string) => void;
  /** Ends an edit made in its place, such as a rename: what was typed goes
   * with the field, and Escape does it without a typed change too. Typed over
   * a text that was refused, it goes back to `accepted` by `onTakeBack`. */
  onCancel?: () => void;
  /** Which part of the document a field changes that saves as it is left, as
   * the page of that document names it (typed-parts.ts). */
  part?: string;
  /** What is typed here is not saved by leaving this field, only by leaving
   * the whole it is a part of: it stands typed until then. */
  typed?: boolean;
}

export interface Whole {
  /** As it is now, with what is typed. */
  readonly now: unknown;
  /** As it was accepted last, where the place knows. */
  readonly accepted?: unknown;
  readonly giveBack: (before: never) => void;
}

/** A range or a list for `whole`, with its own type kept. The place has to say
 * what it knows of the accepted one; undefined where that is nothing. */
export const wholeOf = <V,>(now: V, giveBack: (before: V) => void, accepted: V | undefined): Whole => ({ now, giveBack, ...(accepted !== undefined && { accepted }) });

type Typed = HTMLInputElement | HTMLTextAreaElement;

interface Given<T extends Typed> {
  value?: unknown;
  onBlur?: (event: FocusEvent<T>) => void;
  onChange?: (event: ChangeEvent<T>) => void;
  onKeyDown?: (event: KeyboardEvent<T>) => void;
}

/** What stood in a field, and in all it is a part of, before the first letter
 * typed in it since it was entered. */
const before = new WeakMap<object, { text: string; whole: unknown }>();

/** What a field held as its window went to the back: that leaves the field as
 * well, and its text is on its way, but the cursor stays in it. */
const behind = new WeakMap<object, string>();

const forget = (field: Typed | undefined) => { if (field) { before.delete(field); behind.delete(field); } };

/** Whether something was typed in a field that has not been left since. */
export function typedSinceEntered(field: Typed): boolean {
  const old = before.get(field);
  return old !== undefined && (field.value !== (behind.get(field) ?? old.text) || field.validity?.badInput === true);
}

const listeners = new Set<() => void>();
/** Hear of every change of what is typed in the fields. */
export function watchTyping(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const typing = () => listeners.forEach((listener) => listener());

const composing = (event: KeyboardEvent): boolean => event.nativeEvent?.isComposing === true || event.keyCode === 229;

function oldValue(field: Typed): string | null {
  return field.dataset.accepted ?? before.get(field)?.text ?? null;
}

function changed(field: Typed): boolean {
  if (field.dataset.escape === "stays") return false;
  if (field.dataset.escape === "ends") return true;
  const old = oldValue(field);
  // A number field reads as empty while what is typed is no number yet.
  return old !== null && (field.value !== old || field.validity?.badInput === true);
}

/** Whether Escape belongs to the field it was pressed in, for a listener that
 * hears the key before the field does. */
export function escapeBelongsToField(target: EventTarget | null): boolean {
  const field = target as Partial<Typed> | null;
  return !!field && "value" in field && !!field.dataset && changed(field as Typed);
}

/** Whether something typed in a field is saved by leaving it, and it has not
 * been left. */
export function leavesTyped(target: EventTarget | null): boolean {
  const field = target as Partial<Typed> | null;
  return !!field && "value" in field && field.dataset?.onLeave !== undefined && changed(field as Typed);
}

/** The old value, told to the place as a browser tells an undone change. */
function asTyped<T extends Typed>(event: KeyboardEvent<T>, field: T): ChangeEvent<T> {
  return {
    ...event, type: "change", target: field, currentTarget: field,
    nativeEvent: { ...event.nativeEvent, inputType: "historyUndo" },
    preventDefault() {}, stopPropagation() {},
  } as unknown as ChangeEvent<T>;
}

/** The handlers and marks of a kit field, around the place's own. */
export function takesBack<T extends Typed>(given: Given<T>, { accepted, whole, onTakeBack, onCancel, part, typed }: TakesBack) {
  /** All it is a part of as it was, or undefined where nothing of it changed. */
  const wholeBefore = (field: T): { was: unknown } | undefined => {
    if (!whole) return undefined;
    const typed = before.get(field);
    const was = whole.accepted ?? (typed ? typed.whole : whole.now);
    return JSON.stringify(was) === JSON.stringify(whole.now) && !field.validity?.badInput ? undefined : { was };
  };
  return {
    "data-accepted": accepted ?? undefined,
    // What stands in it is taken as it is left (steps-away.ts asks).
    "data-on-leave": given.onBlur ? "" : undefined,
    "data-escape": onCancel ? "ends" : accepted === null ? "stays" : undefined,
    "data-part": part,
    "data-typed": typed ? "" : undefined,
    onBlur: (event: FocusEvent<T>) => {
      // The window going to the back leaves the field where it is.
      const field: T | undefined = event.currentTarget;
      if (field?.ownerDocument?.activeElement !== field) forget(field);
      else if (field) behind.set(field, field.value);
      given.onBlur?.(event);
      typing();
    },
    onChange: given.onChange && ((event: ChangeEvent<T>) => {
      const field: T | undefined = event.currentTarget;
      if (field && !before.has(field)) before.set(field, { text: String(given.value ?? ""), whole: whole?.now });
      given.onChange?.(event);
      typing();
    }),
    onKeyDown: (event: KeyboardEvent<T>) => {
      given.onKeyDown?.(event);
      const field: T | undefined = event.currentTarget;
      if (!field || composing(event)) return;
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const all = wholeBefore(field);
      if (whole ? !all : !changed(field)) return;
      // Consumed: the window or panel around the field stays.
      event.preventDefault();
      // The field goes with the next drawing, and its text with it.
      if (onCancel) {
        const under = before.get(field)?.text;
        forget(field);
        onCancel();
        if (under !== undefined && typeof accepted === "string" && under !== accepted) onTakeBack?.(accepted);
        typing();
        return;
      }
      if (whole && all) { forget(field); whole.giveBack(all.was as never); typing(); return; }
      const old = oldValue(field)!;
      forget(field);
      field.value = old;
      if (onTakeBack) onTakeBack(old); else given.onChange?.(asTyped(event, field));
      typing();
    },
  };
}
