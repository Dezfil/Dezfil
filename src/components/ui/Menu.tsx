"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { Button } from "./Button";
import styles from "./Menu.module.css";

/** Enter or Space sent again because it is held down. One press does one
 * thing: a key still held when a menu opens, closes or asks again must not
 * press whatever has the focus by then. */
export const isHeldPress = (e: { key: string; repeat: boolean }) =>
  e.repeat && (e.key === "Enter" || e.key === " ");

/** Every item can dismiss its own menu without the caller threading a
 * closer through the tree. */
const MenuClose = createContext<() => void>(() => {});

/** One menu contract for the application, extracted from
 * the export menu — the audits' reference implementation — with the gap it
 * had closed: it moved focus into the menu only on an arrow-key opening, so
 * Enter and Space left a keyboard user's focus behind on the trigger.
 *
 * The contract: the trigger states haspopup and expanded; a keyboard
 * opening puts focus on the first item; arrows move; Escape closes and
 * returns focus to the trigger; an outside pointer closes without taking
 * focus away from whatever was clicked; a scroll that moves the trigger, or
 * a resize, closes rather than leaving a menu stranded from its trigger.
 *
 * The menu portals out because cards clip their overflow and lift on hover,
 * and a transform hijacks fixed descendants. `portalTarget` exists for the
 * published page, where the menu must land inside the theme-scoped wrapper
 * so the reader's theme reaches it — the document body would strand it
 * outside.
 *
 * The look is the kit's too: the sheet, the row, the group heading and the
 * line are drawn here, and an adopter passes words, icons and, through
 * `menuClassName`, at most a width. */
export function Menu({
  className,
  label,
  triggerLabel,
  triggerClassName,
  trigger,
  triggerProps,
  triggerAs: Own,
  busy,
  onOpen,
  portalTarget,
  align = "end",
  side = "below",
  menuClassName,
  children,
  ...data
}: {
  /** Goes on the trigger's wrapper, which also carries `data-open`. */
  className?: string;
  /** Names the menu itself. */
  label: string;
  /** Names the trigger. Defaults to the menu's label. */
  triggerLabel?: string;
  triggerClassName?: string;
  trigger: ReactNode;
  triggerProps?: { title?: string; "data-hint"?: string };
  /** The trigger as the application's button, in place of a plain one with
   * a look of the adopter's. It is named by its own words. While it is busy,
   * with what the menu started still on its way, it opens nothing and keeps
   * the focus the menu gave back to it. */
  triggerAs?: typeof Button;
  busy?: boolean;
  /** Runs for every opening gesture, immediately before the menu is
   * shown. Consumers use it to refresh state that is only meaningful at
   * the moment the menu opens. It is handed the trigger. */
  onOpen?: (trigger: HTMLElement) => void;
  /** Resolves where the open menu mounts, from the trigger element. */
  portalTarget?: (from: HTMLElement) => Element | null;
  /** Which edge of the trigger the menu hangs from. Action menus at the
   * end of a row hang from the right (the default); a control at the
   * start of a toolbar — the project filter — opens under its own left
   * edge, as its reference draws it. */
  align?: "start" | "end";
  /** Where the menu opens while there is room on both sides. With no room
   * there it turns to the other. */
  side?: "below" | "above";
  /** The menu's width, and nothing of its look. */
  menuClassName?: string;
  children: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const [target, setTarget] = useState<Element | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const focusFirst = useRef(false);
  /** Where the trigger stood when the menu was last placed. */
  const placedFrom = useRef<{ top: number; left: number } | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  /** Escape and an item's own dismissal are keyboard journeys: focus goes
   * back where it came from. An outside pointer is not — the user has
   * already chosen where to be. */
  const closeToTrigger = useCallback(() => {
    close();
    triggerRef.current?.focus();
  }, [close]);

  const items = () => [
    ...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ??
      []),
  ];

  // Placement is re-run whenever the menu's own size changes, not only
  // when it opens: a menu whose content grows in place (export menu
  // opens its layer list underneath) would otherwise keep the position
  // it was measured for and walk off the bottom of the window. The
  // height is bounded to what is actually available and the menu
  // scrolls inside that, because repositioning alone cannot make a
  // twenty-layer list fit on a short screen.
  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    const menu = menuRef.current;
    if (!rect || !menu) return;
    const { width, height } = menu.getBoundingClientRect();
    placedFrom.current = { top: rect.top, left: rect.left };
    const room = {
      below: window.innerHeight - rect.bottom - 14,
      above: rect.top - 14,
    };
    const opensBelow = side === "below"
      ? height <= room.below || room.below >= room.above
      : height > room.above && room.below > room.above;
    const maxHeight = Math.max(120, opensBelow ? room.below : room.above);
    setPos({
      top: opensBelow
        ? rect.bottom + 6
        : Math.max(8, rect.top - 6 - Math.min(height, maxHeight)),
      left:
        align === "start"
          ? Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
          : Math.max(8, rect.right - width),
      maxHeight,
    });
  }, [align, side]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const menu = menuRef.current;
    if (!menu || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    ro.observe(menu);
    return () => ro.disconnect();
  }, [open, place]);

  // Focus lands only once the menu has a position: until then it renders
  // hidden, and focusing a hidden element is a silent no-op — which is how
  // a keyboard opening can look like it worked and leave focus behind.
  useLayoutEffect(() => {
    if (!open || !pos || !focusFirst.current) return;
    focusFirst.current = false;
    items()[0]?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    // A press elsewhere closes the menu, and so does the focus going
    // elsewhere, by Tab or by a shortcut: it stays where it went, and the
    // menu does not answer the next Escape from behind it.
    const onElsewhere = (e: Event) => {
      const node = e.target as Node;
      if (!wrapRef.current?.contains(node) && !menuRef.current?.contains(node))
        close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // An Escape that acted is consumed, so outer surfaces — the drawer's
      // own dismissal, a hosting dialog's Escape — hold for the next
      // press. Capture-phase with the propagation stopped: a document
      // bubble listener registered before this menu (the Dialog's) would
      // otherwise act on the same press, which is how one Escape closed
      // both the catalog and its filter popover.
      e.preventDefault();
      e.stopPropagation();
      closeToTrigger();
    };
    const onScroll = (e: Event) => {
      // A menu bounded to the viewport scrolls INSIDE itself, and that
      // scroll must not read as the page moving out from under it — the
      // capture listener closed the menu the moment a long layer list
      // was wheeled.
      const node = e.target as Node | null;
      if (node && menuRef.current?.contains(node)) return;
      // Only a scroll that moved the trigger strands the menu. The scroll
      // that brought a trigger into view can be delivered a frame after
      // the press that opened the menu, and a scroll elsewhere on the page
      // moves nothing here: neither may close it.
      const rect = triggerRef.current?.getBoundingClientRect();
      const from = placedFrom.current;
      if (rect && from && Math.abs(rect.top - from.top) < 1 && Math.abs(rect.left - from.left) < 1) return;
      close();
    };
    // A resize closes whatever the trigger did: the menu's place and its
    // height were measured for the window as it was.
    const onResize = () => close();
    document.addEventListener("pointerdown", onElsewhere);
    document.addEventListener("focusin", onElsewhere);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onElsewhere);
      document.removeEventListener("focusin", onElsewhere);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, close, closeToTrigger]);

  /** The arrows, Home and End among the rows. From the trigger, which keeps
   * the focus when a pointer opened the menu, they go in at either end. */
  const walk = (e: ReactKeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: at + 1,
      ArrowUp: (at < 0 ? all.length : at) - 1,
      Home: 0,
      End: all.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[(to + all.length) % all.length]?.focus();
  };

  const openMenu = (withFocus: boolean) => {
    focusFirst.current = withFocus;
    const from = triggerRef.current;
    if (from) onOpen?.(from);
    setTarget(from ? (portalTarget?.(from) ?? document.body) : document.body);
    setOpen(true);
  };

  const onTriggerClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (busy) return;
    // Safari does not focus a button on click, and some triggers sit
    // in focus-within-gated rows: hold focus here explicitly.
    triggerRef.current?.focus();
    if (open) close();
    else openMenu(false);
  };
  const onTriggerKeyDown = (e: ReactKeyboardEvent) => {
    if (isHeldPress(e)) return e.preventDefault();
    if (open) return walk(e);
    // A keyboard opening moves focus into the menu; a pointer one
    // leaves it on the trigger. Enter and Space are handled here
    // rather than inferred from the click's detail, which is a
    // brittle way to ask how the button was pressed.
    if (e.key !== "ArrowDown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (!busy) openMenu(true);
  };

  return (
    <span
      {...data}
      ref={wrapRef}
      className={className}
      data-open={open || undefined}
    >
      {Own ? (
        <Own
          ref={triggerRef}
          busy={busy}
          keepsFocus
          title={triggerProps?.title}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={onTriggerClick}
          onKeyDown={onTriggerKeyDown}
        >
          {trigger}
        </Own>
      ) : (
        <button
          {...triggerProps}
          ref={triggerRef}
          type="button"
          className={
            triggerClassName
              ? `${styles.trigger} ${triggerClassName}`
              : styles.trigger
          }
          aria-label={triggerLabel ?? label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={onTriggerClick}
          onKeyDown={onTriggerKeyDown}
        >
          {trigger}
        </button>
      )}
      {open &&
        target &&
        createPortal(
          <span
            ref={menuRef}
            className={
              menuClassName ? `${styles.sheet} ${menuClassName}` : styles.sheet
            }
            role="menu"
            aria-label={label}
            style={
              pos
                ? {
                    position: "fixed",
                    top: pos.top,
                    left: pos.left,
                    maxHeight: pos.maxHeight,
                    overflowY: "auto",
                  }
                : { position: "fixed", top: 0, left: 0, visibility: "hidden" }
            }
            // React sends what happens in here on to whatever holds the
            // trigger: a list's row, which opens on Enter and on a press. A
            // press in the menu is the menu's own.
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
              if (isHeldPress(e)) e.preventDefault();
              else walk(e);
            }}
          >
            <MenuClose.Provider value={closeToTrigger}>
              {children}
            </MenuClose.Provider>
          </span>,
          target,
        )}
    </span>
  );
}

/** What a row holds: an icon, the words with a description under them, and
 * what stands at either end (a tick, a count). A list that keeps its own
 * markup draws its rows with the same. */
export function MenuRow({
  icon,
  start,
  description,
  end,
  children,
}: {
  icon?: ReactNode;
  start?: ReactNode;
  description?: ReactNode;
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {start}
      {icon && (
        <span className={styles.icon} aria-hidden>
          {icon}
        </span>
      )}
      <span className={styles.text}>
        <span className={styles.label}>{children}</span>
        {description && (
          <>
            {" "}
            <span className={styles.description}>{description}</span>
          </>
        )}
      </span>
      {end}
    </>
  );
}

/** For a menu that asks again before it acts, by putting other rows in the
 * place of its own. The row that was pressed goes with the swap, so the
 * focus goes on to the first of the new rows, and back to that row when
 * nothing comes of it. `body` goes on the element that holds the rows. */
export function useAskAgain<What extends string>() {
  const [asked, setAsked] = useState<What | null>(null);
  const body = useRef<HTMLSpanElement>(null);
  const from = useRef<number | null>(null);
  const rows = () => [
    ...(body.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];
  const ask = (what: What, row: HTMLElement) => {
    from.current = rows().indexOf(row);
    setAsked(what);
  };
  const cancel = () => setAsked(null);
  useEffect(() => {
    if (from.current === null) return;
    rows()[asked === null ? from.current : 0]?.focus();
  }, [asked]);
  return { asked, ask, cancel, body };
}

/** The heading over a group of rows, which can be named by it. */
export function MenuHeading({ id, children }: { id?: string; children: ReactNode }) {
  return <span id={id} className={styles.heading}>{children}</span>;
}

/** The line between two groups of rows, and above Delete. */
export function MenuLine() {
  return <span className={styles.line} role="separator" />;
}

/** One row of a menu. An item that navigates renders an anchor; one that
 * acts renders a button. Either way it dismisses the menu and hands focus
 * back to the trigger after choosing. An aria-disabled item is the one
 * exception: it stays focusable and keeps the menu open so its reason
 * remains available. */
export function MenuItem({
  href,
  onSelect,
  icon,
  start,
  description,
  end,
  danger,
  className,
  title,
  disabled,
  why,
  current,
  keepOpen,
  expanded,
  plain,
  children,
}: {
  href?: string;
  /** Return false to refuse the action without dismissing the menu. It is
   * handed the row that was pressed. */
  onSelect?: (row: HTMLElement) => void | boolean;
  /** Drawn before the words. A menu gives every row an icon, or none. */
  icon?: ReactNode;
  /** What stands at the row's start in place of an icon: a tick, or the
   * room of one. */
  start?: ReactNode;
  /** A short line under the words: what the row brings, or why it is held. */
  description?: ReactNode;
  /** What stands at the row's end: a count, a tick, an expander's chevron. */
  end?: ReactNode;
  danger?: boolean;
  /** An unavailable menu action remains in the arrow-key order and can
   * receive focus so its visible reason can be discovered. aria-disabled
   * conveys the state; activation is intentionally a no-op. */
  disabled?: boolean;
  /** The id of the words that say why, where they stand once in the menu for
   * several rows. */
  why?: string;
  /** The row that stands for what is picked now. Its tick is a drawing, so
   * this says it. */
  current?: boolean;
  /** This item changes what the menu shows rather than acting and
   * leaving — an expander. The default is still to dismiss, because
   * that is what almost every item does. */
  keepOpen?: boolean;
  /** An expander's open state, announced as aria-expanded — without it a
   * disclosure row reads as an ordinary item. Chevrons
   * are aria-hidden, so this is the only channel the state has. */
  expanded?: boolean;
  /** A button of the adopter's own look that stands inside the menu and
   * walks with its keys, and is no row of it. */
  plain?: boolean;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const close = useContext(MenuClose);
  const handle = (e: MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (disabled) {
      e.preventDefault();
      return;
    }
    const selected = onSelect?.(e.currentTarget);
    if (selected === false) e.preventDefault();
    if (!keepOpen && selected !== false) close();
  };
  const look = plain
    ? className
    : className
      ? `${styles.item} ${className}`
      : styles.item;
  const body = plain ? (
    children
  ) : (
    <MenuRow icon={icon} start={start} description={description} end={end}>
      {children}
    </MenuRow>
  );
  if (href !== undefined)
    return (
      <a
        role="menuitem"
        href={href}
        className={look}
        title={title}
        aria-current={current || undefined}
        aria-disabled={disabled || undefined}
        aria-describedby={why}
        onClick={handle}
      >
        {body}
      </a>
    );
  return (
    <button
      type="button"
      role="menuitem"
      className={look}
      title={title}
      aria-expanded={expanded}
      aria-current={current || undefined}
      aria-disabled={disabled || undefined}
      aria-describedby={why}
      data-danger={danger || undefined}
      onClick={handle}
    >
      {body}
    </button>
  );
}
