import type { ChangeEvent, FocusEvent, KeyboardEvent } from "react";

/**
 * One rule for Escape in a field: what was typed goes, the value from before
 * it comes back, and nothing else closes. With nothing typed the key is not
 * the field's, and closes the innermost window or panel.
 *
 * The old value goes through the field's own `onChange`, as if it had been
 * typed, so what the map draws from it goes back too, and leaving the field
 * afterwards finds nothing to save. A list the field has open closes first:
 * its own key handler runs before this one and takes the key.
 */
export interface TakesBack {
  /**
   * What Escape gives back, where the field knows it: the saved value of a
   * field that can keep a refused one, or that saves on Enter without being
   * left; nothing (`""`) for a search. Without it, what stood in the field
   * before the first letter typed since it was entered, or since Enter.
   *
   * `null`: Escape is not this field's. A query or a message keeps its text
   * while its window is closed; a search in an open list closes with it.
   */
  accepted?: string | null;
  /** How the place puts the old value back, where typing it would leave
   * something changed: a name that follows a choice until it is typed. */
  onTakeBack?: (old: string) => void;
  /** Ends an edit made in its place, such as a rename: what was typed goes
   * with the field, and Escape does it without a typed change too. */
  onCancel?: () => void;
}

type Typed = HTMLInputElement | HTMLTextAreaElement;

interface Given<T extends Typed> {
  value?: unknown;
  onBlur?: (event: FocusEvent<T>) => void;
  onChange?: (event: ChangeEvent<T>) => void;
  onKeyDown?: (event: KeyboardEvent<T>) => void;
}

/** What stood in a field before the first letter typed in it. */
const before = new WeakMap<object, string>();

const forget = (field: Typed | undefined) => { if (field) before.delete(field); };

const composing = (event: KeyboardEvent): boolean => event.nativeEvent?.isComposing === true || event.keyCode === 229;

function oldValue(field: Typed): string | null {
  return field.dataset.accepted ?? before.get(field) ?? null;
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
export function takesBack<T extends Typed>(given: Given<T>, { accepted, onTakeBack, onCancel }: TakesBack) {
  return {
    "data-accepted": accepted ?? undefined,
    // What stands in it is taken as it is left (steps-away.ts asks).
    "data-on-leave": given.onBlur ? "" : undefined,
    "data-escape": onCancel ? "ends" : accepted === null ? "stays" : undefined,
    onBlur: (event: FocusEvent<T>) => {
      // The window going to the back leaves the field where it is.
      const field: T | undefined = event.currentTarget;
      if (field?.ownerDocument?.activeElement !== field) forget(field);
      given.onBlur?.(event);
    },
    onChange: given.onChange && ((event: ChangeEvent<T>) => {
      const field: T | undefined = event.currentTarget;
      if (field && !before.has(field)) before.set(field, String(given.value ?? ""));
      given.onChange?.(event);
    }),
    onKeyDown: (event: KeyboardEvent<T>) => {
      given.onKeyDown?.(event);
      const field: T | undefined = event.currentTarget;
      if (!field || composing(event)) return;
      if (event.key === "Enter" && field.tagName !== "TEXTAREA") { forget(field); return; }
      if (event.key !== "Escape" || event.defaultPrevented || !changed(field)) return;
      // Consumed: the window or panel around the field stays.
      event.preventDefault();
      if (onCancel) { onCancel(); return; }
      const old = oldValue(field)!;
      before.delete(field);
      field.value = old;
      if (onTakeBack) onTakeBack(old); else given.onChange?.(asTyped(event, field));
    },
  };
}
