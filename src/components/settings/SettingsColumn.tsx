"use client";
import Link from "next/link";
import { useEffect, useId, useRef, type ReactNode } from "react";
import {
  ArrowRightIcon, ChevronIcon, DataServicesIcon, GaugeIcon, KeyIcon, LayersIcon, LookIcon, MapsIcon, PersonIcon, PublishingIcon, ServerIcon, ShieldIcon, SparkleIcon, SlidersIcon, UsersIcon, WorkflowsIcon,
} from "@/components/ui/icons";
import { tabAddress } from "./settings-address";
import { settingsColumn, settingsTab, type SettingsTabId } from "./settings-tabs";
import styles from "./SettingsFrame.module.css";

const ICONS: Record<SettingsTabId, ReactNode> = {
  account: <PersonIcon />,
  tokens: <KeyIcon />,
  assistant: <SparkleIcon />,
  appearance: <LookIcon />,
  general: <SlidersIcon />,
  maps: <MapsIcon />,
  libraries: <LayersIcon />,
  workflows: <WorkflowsIcon />,
  publishing: <PublishingIcon />,
  data: <DataServicesIcon />,
  limits: <GaugeIcon />,
  security: <ShieldIcon />,
  system: <ServerIcon />,
};

/** The column on a phone, where it is one row that opens it. */
export interface ColumnFold {
  /** The tab on screen, which the row names. */
  tab: SettingsTabId;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The search answers under its field: the tabs give it their place. */
  searching: boolean;
}

/** The tab column: the search at its head, You, then Instance, each with
 * the tabs this person may open, and for an admin the Users page under a
 * rule at the foot. No tab is marked current while the search answers. On a
 * phone it is folded: the whole of it stood over the tab, which was then out
 * of sight. */
export function SettingsColumn({ admin, current, search, fold = null }: { admin: boolean; current: SettingsTabId | null; search?: ReactNode; fold?: ColumnFold | null }) {
  const column = settingsColumn(admin);
  const pick = fold ? () => fold.onOpen(false) : undefined;
  const tabs = <>
    {column.groups.map(group => <div key={group.id} className={styles.group}>
      <div className={styles.groupLabel}>{group.label}</div>
      {group.tabs.map(tab => <Link key={tab.id} href={tabAddress(tab.id)} scroll={false} className={styles.item} onClick={pick}
        aria-current={tab.id === current ? "page" : undefined}>
        {ICONS[tab.id]}<span>{tab.label}</span>
      </Link>)}
    </div>)}
    {column.users && <>
      <div className={styles.rule} />
      <Link id="settings-users" href="/users" className={styles.item}><UsersIcon /><span>Users</span><span className={styles.out}><ArrowRightIcon /></span></Link>
    </>}
  </>;
  return fold ? <Folded fold={fold}>{search}{!fold.searching && tabs}</Folded> : <nav className={styles.column} aria-label="Settings">{search}{tabs}</nav>;
}

/** The row that names the tab on screen, and the list under it while it is
 * open. When the list goes with the focus in it, the row has the focus. */
function Folded({ fold: { tab, open, onOpen }, children }: { fold: ColumnFold; children: ReactNode }) {
  const list = useId(), row = useRef<HTMLButtonElement>(null), wasOpen = useRef(open);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    const held = document.activeElement;
    if (closed && (!held || held === document.body || !held.isConnected)) row.current?.focus({ preventScroll: true });
  }, [open]);
  return <nav className={`${styles.column} ${styles.folded}`} aria-label="Settings"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || !open) return;
      event.preventDefault();
      onOpen(false);
    }}>
    <button ref={row} type="button" className={styles.unfold} aria-expanded={open} aria-controls={open ? list : undefined} onClick={() => onOpen(!open)}>
      {ICONS[tab]}<span>{settingsTab(tab)?.label}</span><span className={styles.chevron}><ChevronIcon /></span>
    </button>
    {open && <div id={list} className={styles.list}>{children}</div>}
  </nav>;
}
