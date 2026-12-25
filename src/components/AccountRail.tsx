"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { Account } from "@/lib/metadata/accounts";
import type { WorkspaceLinks } from "@/lib/operator-links";
import { RailDocsLink, RailHelpLink, RailManageAccountLink, RailSettingsLink, RailUsersLink } from "./NavLinks";
import { DISPLAY_NAME_EVENT, UserBadge } from "./UserBadge";
import { accountRequest } from "./settings/api";

const NO_LINKS: WorkspaceLinks = { help: null, service: null };

export function AccountRailView({ account, links = NO_LINKS }: { account: Account | null; links?: WorkspaceLinks }) {
  return <>
    {account?.isAdmin && <RailUsersLink />}
    <RailDocsLink />
    {links.help && <RailHelpLink href={links.help} />}
    <RailSettingsLink />
    {links.service && <RailManageAccountLink href={links.service} />}
    <UserBadge account={account} />
  </>;
}

export function AccountRail({ links }: { links?: WorkspaceLinks }) {
  const [account, setAccount] = useState<Account | null>(null);
  const pathname = usePathname();
  useEffect(() => {
    let current = 0;
    let cancelled = false;
    const refresh = () => {
      const version = ++current;
      void accountRequest<{ account: Account }>("/api/account")
        .then(body => { if (!cancelled && version === current) setAccount(body.account); })
        .catch(() => { if (!cancelled && version === current) setAccount(null); });
    };
    refresh();
    window.addEventListener(DISPLAY_NAME_EVENT, refresh);
    return () => { cancelled = true; window.removeEventListener(DISPLAY_NAME_EVENT, refresh); };
  }, [pathname]);
  return <AccountRailView account={account} links={links} />;
}
