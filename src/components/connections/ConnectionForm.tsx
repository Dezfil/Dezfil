"use client";

import { useEffect, useRef, useState } from "react";
import type { PgConnection } from "@/lib/metadata/connections";
import {
  connectionEndpointsEqual,
  ConnectionInputError,
  parseConnectionUrl,
  resolveCreateConnectionInput,
  resolveUpdateConnectionInput,
  weakerProtection,
} from "@/lib/postgis/connection-input";
import { certificateHelp } from "@/lib/postgis/certificate-failure";
import { CHANNEL_BINDING, demandsChannelBinding } from "@/lib/postgis/protection-parameters";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { readApiError } from "@/components/api";
import { CHECK_NOTE, LEFT_OUT_NOTICE, LOCKED_BY_URL, missingFields, stillMissing, switchesAfter, type MissingFields, type Switches } from "./connection-form-model";
import { shortServerVersion } from "./connection-view";
import { serverUnreachable } from "@/components/failure-copy";
import { CheckIcon, WarnIcon } from "@/components/ui/icons";
import { fieldError, FieldLabel, FieldMessage, TextInput } from "@/components/ui/Field";
import styles from "./ConnectionForm.module.css";

export interface ConnectionFormFields {
  name: string;
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  sslVerify: boolean;
}

type Phase =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "error"; message: string }
  | { kind: "saved"; connection: PgConnection };

const EMPTY: ConnectionFormFields = {
  name: "",
  host: "",
  port: "5432",
  database: "",
  username: "",
  password: "",
  ssl: true,
  sslVerify: true,
};

function fieldsOf(connection?: PgConnection): ConnectionFormFields {
  return connection
    ? {
        name: connection.name,
        host: connection.host,
        port: String(connection.port),
        database: connection.database,
        username: connection.username,
        password: "",
        ssl: connection.ssl,
        sslVerify: connection.sslVerify,
      }
    : EMPTY;
}

export function repointPasswordRequirement(
  mode: "add" | "edit",
  fields: ConnectionFormFields,
  connection?: PgConnection,
): { required: boolean; placeholder?: string } {
  if (
    mode === "edit" &&
    connection &&
    (
      !connectionEndpointsEqual(
        { host: fields.host, port: Number(fields.port) },
        connection,
      ) ||
      weakerProtection(connection, fields)
    )
  ) {
    return {
      required: true,
      placeholder: "Enter the password again",
    };
  }
  return {
    required: false,
    placeholder:
      mode === "edit" ? "Leave blank to keep the stored one" : undefined,
  };
}

class ConnectionFormResponseError extends Error {}

/** Validate locally, then begin the one API request used by both placements. */
export function beginConnectionFormRequest(
  mode: "add" | "edit",
  fields: ConnectionFormFields,
  connection?: PgConnection,
  send: typeof fetch = fetch,
): Promise<PgConnection> {
  const body = {
    name: fields.name,
    host: fields.host,
    port: fields.port,
    database: fields.database,
    username: fields.username,
    password: fields.password,
    ssl: fields.ssl,
    sslVerify: fields.sslVerify,
  };
  if (mode === "add") {
    resolveCreateConnectionInput(body);
  } else if (connection) {
    const resolved = resolveUpdateConnectionInput(body, {
      ...fieldsOf(connection),
      port: connection.port,
      password: "stored-password",
    });
    if (resolved.passwordReentryRequired) {
      throw new ConnectionInputError(
        ERROR_CATALOGUE.connection_password_required,
      );
    }
  } else {
    throw new ConnectionInputError("The connection details are invalid.");
  }

  const endpoint =
    mode === "edit" && connection
      ? `/api/connections/postgis/${connection.id}`
      : "/api/connections/postgis";
  return send(endpoint, {
    method: mode === "edit" ? "PATCH" : "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(async (response) => {
    if (!response.ok) {
      throw new ConnectionFormResponseError(await readApiError(response));
    }
    return (await response.json()) as PgConnection;
  });
}

export function ConnectionForm({
  mode,
  connection,
  title = true,
  cancelLabel = "Cancel",
  refusal = null,
  onCancel,
  onSaved,
}: {
  mode: "add" | "edit";
  connection?: PgConnection;
  title?: boolean;
  cancelLabel?: string;
  /** The instance rule's sentence while it holds back adding a connection:
   * a new one is drawn disabled, and a saved one keeps everything but
   * what would point it at another host, port or database. */
  refusal?: string | null;
  onCancel?: () => void;
  onSaved: (connection: PgConnection) => void;
}) {
  const initial = fieldsOf(connection);
  const [fields, setFields] = useState<ConnectionFormFields>(() => initial);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [urlOpen, setUrlOpen] = useState(mode === "add");
  const [url, setUrl] = useState("");
  /** What a pasted URL filled in, or why it could not be read. */
  const [urlFilled, setUrlFilled] = useState<string | null>(null);
  const [urlProblem, setUrlProblem] = useState<string | null>(null);
  /** What the text in the URL field asks for that Dezfil cannot use, also a
   * text that is refused. While there is any, SSL and the certificate check
   * are on and stay on. */
  const [leftOut, setLeftOut] = useState<readonly string[]>([]);
  const locked = leftOut.length > 0;
  /** The two switches as the person has them, whatever a pasted URL set. */
  const [own, setOwn] = useState<Switches>(initial);
  const [missing, setMissing] = useState<MissingFields>({});
  /** Counts the presses that found something missing or a URL that was
   * refused: each leads to the first of the marked fields. */
  const [refused, setRefused] = useState(0);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);

  const dirty = JSON.stringify(fields) !== JSON.stringify(initial);
  const busy = phase.kind === "testing";
  const saved = phase.kind === "saved";
  const held = refusal !== null;
  const heldNew = held && mode === "add";
  const checkNote = `connection-check-${connection?.id ?? "new"}`;
  const urlProblemId = `connection-url-problem-${connection?.id ?? "new"}`;
  const missingId = (field: string) => `connection-${field}-missing-${connection?.id ?? "new"}`;
  const needed = (field: keyof MissingFields) => fieldError(missing[field], missingId(field));

  const change = <K extends keyof ConnectionFormFields>(field: K, value: ConnectionFormFields[K]) => {
    setFields((current) => ({ ...current, [field]: value }));
    setMissing((current) => stillMissing(current, [field]));
    if (phase.kind === "error" || phase.kind === "saved") {
      setPhase({ kind: "idle" });
    }
  };

  const choose = (switches: Switches) => {
    change("ssl", switches.ssl);
    change("sslVerify", switches.sslVerify);
    setOwn(switches);
  };
  /** The certificate check goes with SSL, and comes back with it as a new
   * connection starts, or as the saved one has it. */
  const changeSsl = (ssl: boolean) =>
    choose({ ssl, sslVerify: ssl && (connection === undefined || !connection.ssl || connection.sslVerify) });

  const fillUrl = (value: string) => {
    setUrl(value);
    setUrlFilled(null);
    setUrlProblem(null);
    // Only what stands in the field holds the switches: without it they stay
    // on and are the person's again.
    if (!value.trim()) {
      setLeftOut([]);
      return;
    }
    try {
      const parsed = parseConnectionUrl(value);
      // A saved check stays when a string asks for less, as the server keeps it.
      const keeps = Boolean(connection?.sslVerify) && fields.sslVerify && parsed.ssl !== undefined && !parsed.sslVerify;
      const { ssl, sslVerify } = keeps ? fields : switchesAfter(parsed, fields, own);
      const named = ["host", "database", "username", "password"].filter(
        (field) => parsed[field as keyof typeof parsed],
      );
      const filled = named.length + (parsed.port ? 1 : 0);
      setFields((current) => {
        const next = { ...current, ssl, sslVerify };
        for (const field of ["host", "database", "username", "password"] as const) {
          if (parsed[field] !== undefined && parsed[field] !== "") {
            next[field] = parsed[field] as string;
          }
        }
        if (parsed.port) {
          next.port = parsed.port;
        }
        return next;
      });
      setMissing((current) => stillMissing(current, named));
      setLeftOut(parsed.leftOut ?? []);
      const sslMessage = keeps
        ? "SSL and the certificate check stay on"
        : !ssl
          ? "SSL not required"
          : sslVerify ? "SSL, certificate checked" : "SSL, certificate not checked";
      if (!parsed.leftOut) setUrlFilled(
        `Filled ${filled} field${filled === 1 ? "" : "s"} from the URL; ${sslMessage}. Check them, then test.`,
      );
      setPhase({ kind: "idle" });
    } catch (error) {
      // Nothing is taken from it but this: what an earlier text filled in is
      // not sent with less than this one asks for.
      const asks = demandsChannelBinding(value);
      setLeftOut(asks ? [CHANNEL_BINDING] : []);
      if (asks) setFields((current) => ({ ...current, ssl: true, sslVerify: true }));
      setUrlProblem(
        error instanceof ConnectionInputError
          ? error.message
          : "That does not look like a Postgres URL.",
      );
    }
  };

  const submit = async () => {
    const empty = missingFields(mode, fields);
    setMissing(empty);
    // Fields beside a URL that was refused are not what the person pasted.
    if (urlProblem || Object.keys(empty).length > 0) {
      setPhase({ kind: "idle" });
      setRefused((count) => count + 1);
      return;
    }
    let pending: Promise<PgConnection>;
    try {
      pending = beginConnectionFormRequest(mode, fields, connection);
    } catch (error) {
      setPhase({
        kind: "error",
        message:
          error instanceof Error ? error.message : "The connection details are invalid.",
      });
      return;
    }

    setPhase({ kind: "testing" });
    try {
      const created = await pending;
      setFields((current) => ({ ...current, password: "" }));
      setUrl("");
      setUrlProblem(null);
      setLeftOut([]);
      setPhase({ kind: "saved", connection: created });
      window.setTimeout(
        () => onSaved(created),
        created.status === "no_postgis" ? 900 : 500,
      );
    } catch (error) {
      setPhase({
        kind: "error",
        message:
          error instanceof ConnectionFormResponseError
            ? certificateHelp(error.message, leftOut)
            : serverUnreachable("save the connection"),
      });
    }
  };

  const result = phase.kind === "saved" ? phase.connection : null;
  const passwordRequirement = repointPasswordRequirement(
    mode,
    fields,
    connection,
  );

  return (
    <div ref={form} className={styles.form}>
      {title ? (
        <h2>{mode === "edit" ? `Edit ${connection?.name ?? "connection"}` : "Connect a PostGIS database"}</h2>
      ) : null}

      {urlOpen ? (
        <div className={styles.urlBox}>
          <div>
            <label className={styles.field}>
              <FieldLabel note="optional">Paste a connection URL</FieldLabel>
              <TextInput
                tier="place"
                className={styles.mono}
                value={url}
                disabled={held}
                {...fieldError(urlProblem, urlProblemId, locked && !urlProblem && urlProblemId)}
                onChange={(event) => fillUrl(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                placeholder="postgres://user:password@host:5432/database?sslmode=verify-full"
              />
            </label>
            <FieldMessage id={urlProblemId} polite data-tone={locked && !urlProblem ? "warn" : undefined}>{urlProblem ?? (locked ? LEFT_OUT_NOTICE : null)}</FieldMessage>
          </div>
          {urlFilled ? (
            <div className={styles.urlFilled}>
              <CheckIcon />
              {urlFilled}
            </div>
          ) : null}
        </div>
      ) : (
        <button className={styles.urlLink} type="button" disabled={held} onClick={() => setUrlOpen(true)}>
          Paste a new connection URL
        </button>
      )}

      <div className={styles.grid}>
        <Field label="Connection name" wide problem={missing.name} problemId={missingId("name")}>
          <TextInput tier="place" value={fields.name} disabled={heldNew} {...needed("name")} onChange={(event) => change("name", event.target.value)} placeholder="City geodata" />
        </Field>
        <Field label="Host" wide problem={missing.host} problemId={missingId("host")}>
          <TextInput tier="place" className={styles.mono} value={fields.host} disabled={held} {...needed("host")} onChange={(event) => change("host", event.target.value)} spellCheck={false} placeholder="db.example.org" />
        </Field>
        <Field label="Port">
          <TextInput tier="place" className={styles.mono} value={fields.port} disabled={held} onChange={(event) => change("port", event.target.value)} inputMode="numeric" />
        </Field>
        <Field label="Database" problem={missing.database} problemId={missingId("database")}>
          <TextInput tier="place" className={styles.mono} value={fields.database} disabled={held} {...needed("database")} onChange={(event) => change("database", event.target.value)} spellCheck={false} />
        </Field>
        <Field label="Username" problem={missing.username} problemId={missingId("username")}>
          <TextInput tier="place" className={styles.mono} value={fields.username} disabled={heldNew} {...needed("username")} onChange={(event) => change("username", event.target.value)} spellCheck={false} />
        </Field>
        <Field label="Password" problem={missing.password} problemId={missingId("password")}>
          <TextInput tier="place" type="password" value={fields.password} disabled={heldNew} {...needed("password")} onChange={(event) => change("password", event.target.value)} placeholder={passwordRequirement.placeholder} required={passwordRequirement.required} autoComplete="new-password" />
        </Field>
      </div>

      {/* Locked switches keep the keyboard, so that the reason is read out at them. */}
      <label className={styles.check}>
        <input type="checkbox" checked={fields.ssl} disabled={heldNew} aria-disabled={locked || undefined} aria-describedby={locked ? checkNote : undefined} onChange={(event) => { if (!locked) changeSsl(event.target.checked); }} />
        Require SSL for this connection
      </label>
      {fields.ssl ? (
        <>
          <label className={styles.check}>
            <input type="checkbox" checked={fields.sslVerify} disabled={heldNew} aria-disabled={locked || undefined} onChange={(event) => { if (!locked) choose({ ssl: true, sslVerify: event.target.checked }); }} aria-describedby={checkNote} />
            Check the server&apos;s certificate
          </label>
          <p id={checkNote} className={styles.checkNote}>
            {locked ? LOCKED_BY_URL : CHECK_NOTE}
          </p>
        </>
      ) : <p className={styles.sslNote}>SSL is not required. The server may still encrypt the connection.</p>}
      <p className={styles.note}>Use a read-only database user. The password is stored encrypted and never shown again.</p>
      {refusal ? <p className={styles.note}>{refusal}</p> : null}

      {phase.kind === "error" ? (
        <div className={styles.error} role="alert"><WarnIcon /> <span>{phase.message}</span></div>
      ) : null}

      <div className={styles.actions}>
        <button className={styles.primary} type="button" onClick={() => void submit()} disabled={busy || saved || heldNew || (mode === "edit" && !dirty)}>
          {busy ? "Testing…" : saved ? "Saved" : mode === "edit" ? "Test & save changes" : "Test & save connection"}
        </button>
        {onCancel ? <button className={styles.secondary} type="button" onClick={onCancel}>{cancelLabel}</button> : null}
        <div className={styles.result} aria-live="polite">
          {busy ? <><span className={styles.spinner} /> Connecting to {fields.host || "the server"}…</> : null}
          {result?.status === "connected" ? <span data-state="ok"><CheckIcon /> Connected · {shortServerVersion(result.serverVersion)} · PostGIS {result.postgisVersion}</span> : null}
          {result?.status === "no_postgis" ? <span data-state="warn"><WarnIcon /> Connected · {shortServerVersion(result.serverVersion)} · PostGIS not installed: only attribute tables can be imported</span> : null}
        </div>
      </div>
    </div>
  );
}

function Field({ label, wide, problem, problemId, children }: {
  label: string;
  wide?: boolean;
  problem?: string;
  problemId?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.cell} data-wide={wide || undefined}>
      <label className={styles.field}>
        <FieldLabel>{label}</FieldLabel>
        {children}
      </label>
      {problemId ? <FieldMessage id={problemId}>{problem}</FieldMessage> : null}
    </div>
  );
}
