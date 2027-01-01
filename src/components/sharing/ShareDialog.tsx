"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import { BoxInput, FieldBox } from "../ui/Field";
import { CheckIcon, ChevronIcon, PlugIcon, XIcon } from "../ui/icons";
import { Menu, MenuItem, MenuLine } from "../ui/Menu";
import { Face } from "../people/Face";
import { Spinner } from "../Spinner";
import { HandOver } from "./HandOver";
import { initials, type PersonLabel, type ProjectPersonWire } from "./people";
import { carryOut, noteOf, type Outcome, type ShareAct } from "./share-acts";
import { findPeople, readPeople } from "./share-client";
import {
  connectionLines,
  everythingLine,
  listNames,
  missLine,
  orderedPeople,
  roleAllows,
  roleTitle,
  roleWithArticle,
  transferable,
  USERS_LINE,
  type ConnectionBound,
  type MemberRole,
} from "./share-model";
import { useSignedInSqlName } from "./signed-in";
import { invalidateProjectPeople } from "./use-project-people";
import styles from "./ShareDialog.module.css";

/**
 * The share dialog, one sheet: the people field with the Viewer or Editor
 * choice and Add on top, what the picked role gives under it, the directory
 * searched behind it; the project's people below, its owner pinned first,
 * each with a role menu and a remove revealed on hover or focus, always
 * there without a mouse, a deactivated member dimmed and marked; the hand-over revealed under the
 * owner's row from a member's "Make owner…"; and the quiet line naming a
 * dataset that refreshes through one of the owner's connections. Thin over
 * the API: every change is the API's, and what is said of one that did not
 * go through is worked out in share-acts.
 */

const SEARCH_MS = 150;

interface Status {
  text: ReactNode;
  undo?: () => void;
}

export function ShareDialog({
  projectId,
  projectName,
  counts,
  tables,
  onClose,
  onTransferred,
}: {
  projectId: string;
  projectName: string;
  counts: { maps: number; workflows: number; datasets: number };
  /** The project's datasets: those of the owner's that refresh through a
   * connection get their line. */
  tables: readonly ConnectionBound[];
  onClose: () => void;
  /** The project now has another owner; the sentence says who. */
  onTransferred: (sentence: string) => void;
}) {
  const me = useSignedInSqlName();
  const [people, setPeople] = useState<ProjectPersonWire[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ for: string; people: PersonLabel[] } | null>(null);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<PersonLabel[]>([]);
  const [role, setRoleChoice] = useState<MemberRole>("viewer");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [note, setNote] = useState<{ text: string; reload?: boolean } | null>(null);
  // Who the hand-over is for, whose menu opened it, and by which press.
  const [handOver, setHandOver] = useState<{ to: string; from: string; press: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const members = useRef<HTMLDivElement>(null);
  const resultsId = useId();

  useEffect(() => {
    let cancelled = false;
    readPeople(projectId).then(
      (answer) => {
        // A change made meanwhile was answered with newer people.
        if (!cancelled) setPeople((known) => known ?? answer);
      },
      (e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, attempt]);

  // The directory, behind the field: the newest query's answer only.
  const typed = query.trim();
  useEffect(() => {
    if (typed === "") return;
    let cancelled = false;
    const timer = setTimeout(() => {
      findPeople(typed).then(
        (answer) => {
          if (!cancelled) setFound({ for: typed, people: answer });
        },
        (e: unknown) => {
          if (!cancelled) setNote({ text: e instanceof Error ? e.message : String(e) });
        },
      );
    }, SEARCH_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [typed]);

  const held = useMemo(() => new Map((people ?? []).map((p) => [p.sqlName, p])), [people]);
  const hits = found && found.for === typed ? found.people : null;
  const rows = (hits ?? []).map((person) => {
    const holder = held.get(person.sqlName);
    const state = holder
      ? holder.role === "owner"
        ? "Owner"
        : roleTitle(holder.role)
      : picked.some((p) => p.sqlName === person.sqlName)
        ? "On the list"
        : null;
    return { person, state };
  });
  const addable = rows.filter((r) => r.state === null);

  /** The people as they were just read or answered; every mark that counts
   * them re-reads. */
  const learned = (next: ProjectPersonWire[]) => {
    setPeople(next);
    setLoadError(null);
    invalidateProjectPeople();
  };

  /** Send one change. Gives the people it left behind when it is stored;
   * else says what did not happen, and gives nothing. */
  const carry = async (act: ShareAct, untried: PersonLabel[] = []): Promise<Extract<Outcome, { is: "done" }> | null> => {
    const outcome = await carryOut(projectId, act, me);
    if (outcome.is === "done") return outcome;
    if (outcome.is === "refused" && outcome.people) learned(outcome.people);
    setNote(noteOf(act, outcome, untried));
    return null;
  };

  const pick = (person: PersonLabel) => {
    setPicked((list) => (list.some((p) => p.sqlName === person.sqlName) ? list : [...list, person]));
    setQuery("");
    setFound(null);
    setResultsOpen(false);
    setActive(0);
    field.current?.focus();
  };

  /** One press at a time; the last one's note goes as the next begins. */
  const press = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNote(null);
    try {
      await work();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const add = () => {
    if (picked.length === 0) return;
    void press(async () => {
      const added: string[] = [];
      for (const [at, person] of picked.entries()) {
        const done = await carry({ kind: "add", person, role }, picked.slice(at + 1));
        if (!done?.people) break;
        learned(done.people);
        // Two people may share a name, never a SQL name.
        setPicked((list) => list.filter((p) => p.sqlName !== person.sqlName));
        added.push(person.name);
      }
      if (added.length > 0) setStatus({ text: <>Added <b>{listNames(added)}</b> as {roleTitle(role)}.</> });
    });
  };

  const change = (person: ProjectPersonWire, to: MemberRole) => {
    if (person.role === to) return;
    void press(async () => {
      const done = await carry({ kind: "role", person, role: to });
      if (!done?.people) return;
      learned(done.people);
      setStatus({ text: <><b>{person.name}</b> is now {roleWithArticle(to)}.</> });
    });
  };

  const remove = (person: ProjectPersonWire) => {
    if (person.role === "owner") return;
    const was = person.role;
    void press(async () => {
      const done = await carry({ kind: "remove", person });
      if (!done?.people) return;
      learned(done.people);
      // Undo puts an active person back with the role they held; a
      // deactivated one could not be given a role again.
      setStatus({ text: <>Removed <b>{person.name}</b>.</>, undo: person.deactivated ? undefined : () => restore(person, was) });
      setHandOver((now) => (now?.to === person.sqlName ? null : now));
    });
  };

  const restore = (person: PersonLabel, was: MemberRole) =>
    void press(async () => {
      const done = await carry({ kind: "restore", person, role: was });
      if (!done?.people) return;
      learned(done.people);
      setStatus(null);
    });

  const handOverTo = (to: ProjectPersonWire) =>
    void press(async () => {
      if (!(await carry({ kind: "transfer", person: to }))) return;
      invalidateProjectPeople();
      onTransferred(`${to.name} owns ${projectName} now.`);
    });

  /** Put away, its focus goes back to the menu it was opened from. */
  const cancelHandOver = () => {
    const row = members.current?.querySelector<HTMLElement>(`[data-member="${handOver?.from}"]`);
    setHandOver(null);
    row?.querySelector("button")?.focus();
  };

  const ordered = people ? orderedPeople(people) : [];
  const eligible = people ? transferable(people) : [];
  const recipient = eligible.find((p) => p.sqlName === handOver?.to);
  const allows = roleAllows(role);
  const lines = connectionLines(tables, me);
  const showResults = resultsOpen && typed !== "" && hits !== null;

  return (
    <Dialog label={`Share ${projectName}`} onClose={onClose} className={styles.dialog} data-share-dialog>
      <div className={styles.head}>
        <span className={styles.title}>
          Share <strong>{projectName}</strong>
        </span>
        <small>{everythingLine(counts)}</small>
      </div>
      <div className={styles.body}>
        <div className={styles.addRow}>
          <FieldBox as="label" className={styles.pick}>
            {picked.map((person) => (
              <span key={person.sqlName} className={styles.token} data-picked={person.sqlName}>
                <Face person={person} letters={initials(person.name)} className={styles.avatar} />
                <span className={styles.name} title={person.name}>{person.name}</span>
                <button
                  type="button"
                  aria-label={`Take ${person.name} off the list`}
                  onClick={() => setPicked((list) => list.filter((p) => p.sqlName !== person.sqlName))}
                >
                  <XIcon />
                </button>
              </span>
            ))}
            <BoxInput
              accepted=""
              className={styles.pickInput}
              ref={field}
              type="text"
              value={query}
              placeholder={picked.length ? "" : "Add people by name or email"}
              aria-label="Add people by name or email"
              autoComplete="off"
              role="combobox"
              aria-controls={resultsId}
              aria-expanded={showResults}
              onChange={(e) => {
                setQuery(e.target.value);
                setResultsOpen(true);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  if (addable.length === 0) return;
                  setActive((i) => (i + (e.key === "ArrowDown" ? 1 : addable.length - 1)) % addable.length);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (showResults && addable[active]) pick(addable[active].person);
                  else add();
                } else if (e.key === "Backspace" && query === "" && picked.length > 0) {
                  setPicked((list) => list.slice(0, -1));
                } else if (e.key === "Escape" && showResults) {
                  // The results close; the dialog stays.
                  e.preventDefault();
                  e.stopPropagation();
                  setResultsOpen(false);
                }
              }}
            />
          </FieldBox>
          <span className={styles.roles} role="group" aria-label="Role">
            {(["viewer", "editor"] as const).map((r) => (
              <button key={r} type="button" aria-pressed={role === r} onClick={() => setRoleChoice(r)}>
                {roleTitle(r)}
              </button>
            ))}
          </span>
          <Button variant="primary" className={styles.addBtn} disabled={picked.length === 0} busy={busy && picked.length > 0} onClick={add}>
            Add
          </Button>
          {showResults && (
            <div id={resultsId} className={styles.results} data-share-results>
              {rows.length === 0 ? (
                <div className={styles.miss} role="status" data-share-miss>
                  <b>{missLine(typed)}</b>
                  <span>{USERS_LINE}</span>
                </div>
              ) : (
                <div role="listbox" aria-label="People">
                  {rows.map(({ person, state }) => (
                    <button
                      key={person.sqlName}
                      type="button"
                      role="option"
                      aria-selected={state === null && addable[active]?.person.sqlName === person.sqlName}
                      className={styles.result}
                      disabled={state !== null}
                      data-active={(state === null && addable[active]?.person.sqlName === person.sqlName) || undefined}
                      data-result={person.sqlName}
                      onClick={() => pick(person)}
                    >
                      <Who person={person} small />
                      {state && <span className={styles.resultTail}>{state}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <p className={styles.allows} aria-live="polite" data-role-allows={role}>
          <b>{allows.who}</b> {allows.can}
        </p>

        {note && (
          <ErrorNote message={note.text} onDismiss={() => setNote(null)}>
            {note.reload && <Button onClick={() => window.location.reload()}>Reload the page</Button>}
          </ErrorNote>
        )}
        {loadError && (
          <ErrorNote
            message={loadError}
            onRetry={() => {
              setLoadError(null);
              setAttempt((n) => n + 1);
            }}
          />
        )}

        {!loadError && (
          <div className={styles.listHead}>
            People with access {people && <small>{ordered.length}</small>}
          </div>
        )}
        {!people && !loadError && (
          <p className={styles.loading} role="status" data-share-loading>
            <Spinner />
            Loading people…
          </p>
        )}
        {people && (
          <>
            <div className={styles.members} ref={members} data-share-members>
              {ordered.map((person) => (
                <MemberRow
                  key={person.sqlName}
                  person={person}
                  me={me}
                  busy={busy}
                  onRole={(to) => change(person, to)}
                  onRemove={() => remove(person)}
                  onHandOver={() => setHandOver((now) => ({ to: person.sqlName, from: person.sqlName, press: (now?.press ?? 0) + 1 }))}
                >
                  {person.role === "owner" && recipient && (
                    <HandOver
                      key={handOver?.press}
                      recipient={recipient}
                      eligible={eligible}
                      busy={busy}
                      onPick={(to) => setHandOver((now) => now && { ...now, to })}
                      onCancel={cancelHandOver}
                      onConfirm={() => handOverTo(recipient)}
                    />
                  )}
                </MemberRow>
              ))}
            </div>
            {lines.map((line) => (
              <p key={line.connection} className={styles.note} data-connection-line>
                <PlugIcon />
                <span>
                  <b>{listNames(line.datasets)}</b> {line.datasets.length === 1 ? "refreshes" : "refresh"} from your{" "}
                  <b>{line.connection}</b> connection. Only you can refresh {line.datasets.length === 1 ? "it" : "them"}.
                </span>
              </p>
            ))}
          </>
        )}
      </div>
      <div className={styles.foot}>
        <span className={styles.status} role="status">
          {status?.text}
          {status?.undo && (
            <button type="button" onClick={status.undo}>
              Undo
            </button>
          )}
        </span>
        <Button size="chrome" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}

/** A person as the Users ledger draws one: their face, the name, the SQL
 * name in mono beneath. */
function Who({
  person,
  you = false,
  deactivated = false,
  small = false,
}: {
  person: PersonLabel;
  you?: boolean;
  deactivated?: boolean;
  small?: boolean;
}) {
  return (
    <span className={styles.who} data-small={small || undefined}>
      <Face person={person} letters={initials(person.name)} className={styles.avatar} />
      <span className={styles.identity}>
        <b>
          <span className={styles.name}>{person.name}</span>
          {you && <span className={styles.you}>You</span>}
        </b>
        <small>
          <span className={styles.sqlName}>{person.sqlName}</span>
          {deactivated && <span>Deactivated</span>}
        </small>
      </span>
    </span>
  );
}

function MemberRow({
  person,
  me,
  busy,
  onRole,
  onRemove,
  onHandOver,
  children,
}: {
  person: ProjectPersonWire;
  me: string | null;
  busy: boolean;
  onRole: (role: MemberRole) => void;
  onRemove: () => void;
  onHandOver: () => void;
  children?: ReactNode;
}) {
  const owner = person.role === "owner";
  let roleCell: ReactNode;
  if (person.role === "owner") {
    roleCell = <span className={styles.roleText}>Owner</span>;
  } else if (person.deactivated) {
    // A deactivated member's grant is inert and cannot be changed; their
    // row stays, marked, until the owner removes it.
    roleCell = <span className={styles.roleText}>{roleTitle(person.role)}</span>;
  } else {
    const role = person.role;
    roleCell = (
      <RoleMenu person={person} current={roleTitle(role)}>
        {(["viewer", "editor"] as const).map((r) => (
          <MenuItem
            key={r}
            onSelect={() => onRole(r)}
            start={<span className={styles.mark}>{role === r ? <CheckIcon /> : null}</span>}
          >
            {roleTitle(r)}
          </MenuItem>
        ))}
        <MenuLine />
        <MenuItem onSelect={onHandOver} start={<span className={styles.mark} />}>
          Make owner…
        </MenuItem>
      </RoleMenu>
    );
  }
  return (
    <>
      <div className={styles.row} data-off={person.deactivated || undefined} data-member={person.sqlName}>
        <Who person={person} you={person.sqlName === me} deactivated={person.deactivated} />
        <span className={styles.roleCell}>{roleCell}</span>
        {owner ? (
          <span className={styles.removeGap} />
        ) : (
          <button
            type="button"
            className={styles.remove}
            aria-label={`Remove ${person.name}`}
            disabled={busy}
            onClick={onRemove}
          >
            <XIcon />
          </button>
        )}
      </div>
      {children}
    </>
  );
}

function RoleMenu({ person, current, children }: { person: PersonLabel; current: string; children: ReactNode }) {
  return (
    <Menu
      label={`${person.name}'s role`}
      triggerLabel={`${person.name}, ${current}`}
      className={styles.roleWrap}
      triggerClassName={styles.roleBtn}
      menuClassName={styles.menu}
      trigger={
        <>
          {current}
          <ChevronIcon />
        </>
      }
    >
      {children}
    </Menu>
  );
}
