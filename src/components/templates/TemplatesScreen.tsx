"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BUILT_IN_ATTRIBUTION } from "@/lib/basemap";
import type { TemplateList } from "@/lib/templates/card";
import { useOperations } from "../builder/drawer/use-operations";
import { IconSearch } from "../gallery-icons";
import gallery from "../gallery.module.css";
import { ListHeading } from "../ListHeading";
import { listIn, readJson } from "../read-failure";
import { PicturesCreditLine } from "../PictureCredit";
import { useTheme } from "../theme";
import { BoxInput, FieldBox } from "../ui/Field";
import { useAsync } from "../ui/AsyncState";
import { InfoIcon, TemplateIcon } from "../ui/icons";
import { ListArea } from "../ui/ListArea";
import { listShown } from "../list-states";
import { holdPicturesWhenIdle } from "../held-pictures";
import { filterLeft, rememberedTemplates, rememberFilter, rememberTemplates, standingTemplates } from "./list-memory";
import { TemplateCard } from "./TemplateCard";
import { TemplateCopyDialog } from "./TemplateCopyDialog";
import { useTemplateCodeAtRest } from "./template-ahead";
import styles from "./Templates.module.css";
import {
  carriesTag,
  matchesSearch,
  refreshes,
  screenLine,
  tagChips,
  templateAddress,
  templatePictureAddresses,
  type TagPick,
} from "./template-model";

/**
 * The Templates page: one card per template, in the list's order (the
 * shipped ones first, then the catalogue's), maps and workflow examples
 * in one grid. The page draws from what the server holds at once and asks
 * it to read the catalogue after, so it never waits on the catalogue;
 * while the catalogue lists nothing here, one line says why. A search box
 * narrows by title, question, place and credit, the tag chips by tag, with
 * counts that follow the search; there is no sort, since the list's order
 * is the curated one. With no card at all there is nothing to narrow: the
 * page shows its line alone, with neither the search box nor a chip.
 */

async function templateList(doing: string, url: string, method = "GET"): Promise<TemplateList> {
  const list = await readJson<TemplateList>(doing, url, { method, cache: "no-store" });
  return { ...list, templates: listIn(list, "templates") };
}
const readTemplates = () => templateList("load the templates", "/api/templates");
const refreshTemplates = () => templateList("read the template catalogue", "/api/templates/refresh", "POST");

/** The refresh's answer, with the list it refreshed: a retried list asks
 * again, and an answer never lands on a list it was not asked for. */
interface Refreshed {
  of: TemplateList;
  list: TemplateList | null;
  error: string | null;
}

export function TemplatesScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { operations } = useOperations();
  const { state, retry } = useAsync(readTemplates, "templates");
  const first = state.status === "ready" ? state.value : null;
  const [remembered, setRemembered] = useState(rememberedTemplates);
  const [refreshed, setRefreshed] = useState<Refreshed | null>(null);
  // Back from a template, the list is as narrow as it was.
  const [query, setQuery] = useState(() => filterLeft().query);
  const [picked, setPicked] = useState<TagPick>(() => filterLeft().picked);
  useEffect(() => rememberFilter({ query, picked }), [query, picked]);
  const [copying, setCopying] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" focuses search, unless the person is already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!first || !refreshes(first.catalogue)) return;
    let cancelled = false;
    refreshTemplates().then(
      (list) => {
        if (!cancelled) setRefreshed({ of: first, list, error: null });
      },
      (cause: unknown) => {
        if (!cancelled) {
          setRefreshed({
            of: first,
            list: null,
            error: cause instanceof Error ? cause.message : "The template catalogue could not be read.",
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [first]);

  const answer = refreshed && refreshed.of === first ? refreshed : null;
  const list = state.status === "failed" ? null : standingTemplates(first, answer?.list ?? null, remembered);
  useEffect(() => {
    if (list) rememberTemplates(list);
  }, [list]);
  useEffect(() => (list ? holdPicturesWhenIdle(templatePictureAddresses(list.templates, theme)) : undefined), [list, theme]);
  useTemplateCodeAtRest(state.status !== "pending", list?.templates ?? null);
  const reading = first !== null && refreshes(first.catalogue) && answer === null;
  const line = screenLine(list, answer?.error ?? null, reading);

  // A chip only for a tag some template carries; a pick whose tag left the
  // list (a refresh replaced it) reads as All.
  const chips = useMemo(() => (list ? tagChips(list.templates, query) : null), [list, query]);
  const pick: TagPick = chips?.some((chip) => chip.pick === picked) ? picked : "all";
  // Shown until a list has answered with no card at all.
  const narrowing = !list || list.templates.length > 0;
  const shown = useMemo(
    () => list?.templates.filter((card) => carriesTag(card, pick) && matchesSearch(card, query)) ?? null,
    [list, pick, query],
  );
  // A map template's picture is drawn on the built-in style for its theme,
  // as the copy records it, so a page showing one credits that style.
  const pictured = shown?.some((card) => !card.steps && card.picture === "kept") ?? false;

  const groupOf = useCallback(
    (operation: string) => operations?.find((o) => o.id === operation)?.group ?? null,
    [operations],
  );
  const labelOf = useMemo(
    () =>
      operations
        ? (operation: string) => operations.find((o) => o.id === operation)?.label ?? operation
        : null,
    [operations],
  );

  const place = listShown("templates", {
    read: state.status === "pending" && list ? { status: "ready", value: list } : state,
    held: list?.templates.length ?? 0,
    left: shown?.length ?? 0,
    query,
    chip: pick !== "all",
  });

  return (
    <div className={`${styles.screen} ${gallery.listPage}`}>
      <ListHeading
        title="Templates"
        titleRef={titleRef}
        line="Finished maps and workflows on open data. Open one to see how it is made, or make a copy to work on."
      />
      {narrowing && (
        <div className={gallery.toolbar}>
          <FieldBox as="label" className={gallery.search}>
            <IconSearch />
            <BoxInput
              ref={searchRef}
              accepted=""
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates…"
              aria-label="Search templates"
            />
            <kbd>/</kbd>
          </FieldBox>
          <div className={gallery.chips} role="group" aria-label="Filter templates">
            {/* Counts appear once the list has answered: a chip saying 0
                while it is read would be wrong. */}
            {chips === null ? (
              <button type="button" className={gallery.filterChip} data-on>
                All
              </button>
            ) : (
              chips.map((chip) => (
                <button
                  type="button"
                  key={chip.pick}
                  className={gallery.filterChip}
                  data-on={chip.pick === pick || undefined}
                  onClick={() => setPicked(chip.pick)}
                >
                  {chip.label}
                  <span className={gallery.chipCount}> · {chip.count}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
      {line && (
        <p className={styles.catalogueLine} role="status" data-catalogue-line>
          <InfoIcon />
          <span>{line}</span>
        </p>
      )}
      <div className={gallery.scroller}>
        <ListArea
          shown={place}
          icon={<TemplateIcon />}
          title={titleRef}
          search={searchRef}
          onAgain={() => {
            // Whoever asks again sees that it loads, and not the list from before.
            setRemembered(null);
            retry();
          }}
          onClear={() => {
            setQuery("");
            setPicked("all");
          }}
        >
          {() =>
            shown && shown.length > 0 ? (
              <div className={gallery.grid}>
                {shown.map((card, i) => (
                  <TemplateCard
                    key={card.id}
                    card={card}
                    index={i}
                    still={remembered !== null}
                    theme={theme}
                    groupOf={groupOf}
                    labelOf={labelOf}
                    onOpen={() => {
                      router.push(templateAddress(card.id));
                    }}
                    onCopy={() => setCopying(card.id)}
                  />
                ))}
              </div>
            ) : line ? null : (
              <p className={gallery.empty}>No templates on this server yet.</p>
            )
          }
        </ListArea>
      </div>
      {/* Under the scroller, as on Maps: the cards crop the credit the
          pictures carry in their corner. */}
      <PicturesCreditLine lines={pictured ? BUILT_IN_ATTRIBUTION : []} placement="page" />
      {copying ? <TemplateCopyDialog key={copying} id={copying} onClose={() => setCopying(null)} /> : null}
    </div>
  );
}
