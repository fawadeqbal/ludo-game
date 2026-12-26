"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Ban, Bot, Coins as CoinsIcon, ImageOff, LogOut, MessageSquareOff, MoreHorizontal, Package, Pencil, ShieldCheck, Undo2, Users, VolumeX } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { Coins, Gems, IdChip, Time, UserCell } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, ErrorState, PageHeader } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Avatar, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useCan, useMe } from "@/features/auth/session";
import { ticketsOfHref } from "@/features/support/api";
import { staffHref } from "@/features/team/api";
import { rpc } from "@/lib/api/client";
import type { PlayerDetail } from "@/lib/api/types";
import { itemName, lookLabel, lookName } from "@/lib/catalog";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { playerKeys, usePlayer } from "./api";
import { ItemsDialog, RenameDialog, RestrictDialog, WalletDialog } from "./player-dialogs";
import { DevicesTab } from "./devices";
import { ChatTab, FriendsTab, GamesTab, HistoryTab, NotesTab, WalletTab } from "./player-tabs";

export function PlayerPage({ id }: { id: string }) {
  const q = usePlayer(id);
  if (!id) return <ErrorState error={new Error("No player chosen. Open one from the Players list.")} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-96" />;
  return <PlayerView player={q.data} />;
}

function PlayerView({ player: p }: { player: PlayerDetail }) {
  const can = useCan();
  const wallet = can(P.WalletView);
  const tabs = [
    { id: "games", label: "Games", count: p.games, show: true },
    { id: "wallet", label: "Wallet", show: wallet },
    { id: "friends", label: "Friends", count: p.counts.friends || undefined, show: true },
    { id: "chat", label: "Chat", count: p.counts.chat || undefined, show: can(P.ModerationView) },
    { id: "devices", label: "Devices", count: undefined, show: true },
    { id: "notes", label: "Notes", count: p.counts.notes || undefined, show: true },
    { id: "history", label: "History", show: true },
  ].filter((t) => t.show);
  const levelInto = p.xp % 100;

  return (
    <div>
      <PageHeader
        back={{ href: "/players", label: "Players" }}
        title={
          <span className="flex items-center gap-3">
            <Avatar src={avatarUrl(p.avatarPath) ?? undefined} name={p.name || "?"} size={44} />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">{p.name}</span>
              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted">
                <IdChip id={p.id} label="Player id" />
                {p.friendCode && <IdChip id={p.friendCode} label="Friend code" />}
                {p.online ? (
                  <Badge tone="ok" dot>
                    Online
                  </Badge>
                ) : (
                  <span>
                    Last active <Time iso={p.lastSeenAt} />
                  </span>
                )}
              </span>
            </span>
          </span>
        }
        actions={<PlayerActions player={p} />}
      >
        <div className="mt-3 flex flex-wrap gap-1.5">
          {p.bannedUntil && (
            <Badge tone="bad">
              <Ban /> {new Date(p.bannedUntil).getFullYear() > new Date().getFullYear() + 5 ? "Banned for good" : `Banned until ${format.dateTime(p.bannedUntil)}`}
            </Badge>
          )}
          {p.mute && (
            <Badge tone="warn">
              <VolumeX /> Muted in chat until {format.dateTime(p.mute.until)}
            </Badge>
          )}
          {p.guest && <Badge>Guest account</Badge>}
          {p.bot && (
            <Badge tone="primary">
              <Bot /> Game bot
            </Badge>
          )}
          {p.isStaff && (
            <Badge tone="primary">
              <ShieldCheck /> Staff
            </Badge>
          )}
        </div>
      </PageHeader>

      {(p.bannedUntil || p.mute) && (
        <div className="mb-5 space-y-1 rounded-xl border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-text">
          {p.bannedUntil && <p>Ban reason: {p.bannedReason ?? "not written down"}</p>}
          {p.mute && (
            <p>
              Mute reason: {p.mute.reason ?? "not written down"} <span className="text-muted">· by {p.mute.by} <Time iso={p.mute.at} /></span>
            </p>
          )}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {wallet ? (
              <>
                <Mini label="Coins" value={<Coins value={p.coins ?? 0} />} />
                <Mini label="Gems" value={<Gems value={p.gems ?? 0} />} />
              </>
            ) : (
              <>
                <Mini label="Games" value={format.number(p.games)} />
                <Mini label="Wins" value={format.number(p.wins)} />
              </>
            )}
            <Mini label="Level" value={<span>{p.level} <span className="text-xs font-normal text-muted">{levelInto}/100 XP</span></span>} />
            <Mini label="Win rate" value={p.games ? format.percent(p.wins / p.games) : "—"} />
          </div>
          <Tabs defaultValue={tabs[0]?.id}>
            <TabsList>
              {tabs.map((t) => (
                <TabsTrigger key={t.id} value={t.id} count={t.count}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="pt-4">
              <TabsContent value="games">
                <GamesTab playerId={p.id} />
              </TabsContent>
              <TabsContent value="wallet">
                <WalletTab playerId={p.id} />
              </TabsContent>
              <TabsContent value="friends">
                <FriendsTab playerId={p.id} />
              </TabsContent>
              <TabsContent value="chat">
                <ChatTab playerId={p.id} />
              </TabsContent>
              <TabsContent value="devices">
                <DevicesTab playerId={p.id} />
              </TabsContent>
              <TabsContent value="notes">
                <NotesTab playerId={p.id} />
              </TabsContent>
              <TabsContent value="history">
                <HistoryTab playerId={p.id} />
              </TabsContent>
            </div>
          </Tabs>
        </div>

        <aside className="space-y-5">
          <Card>
            <CardHeader title="Account" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Signs in with", value: p.guest ? "Guest (not saved yet)" : (p.email ?? "—") },
                  { label: "Joined", value: <Time iso={p.createdAt} mode="date" /> },
                  { label: "Last sign-in", value: <Time iso={p.lastSignInAt} /> },
                  { label: "Signed in on", value: `${p.counts.sessions} device${p.counts.sessions === 1 ? "" : "s"}` },
                  { label: "Notifications", value: p.counts.pushDevices ? `On for ${p.counts.pushDevices} device${p.counts.pushDevices === 1 ? "" : "s"}` : "Off" },
                  {
                    label: "Support tickets",
                    hidden: !can(P.TicketsView),
                    value: (
                      <Link href={ticketsOfHref(p.id)} className="text-primary hover:underline">
                        See their tickets
                      </Link>
                    ),
                  },
                  { label: "Lets friends watch", value: p.watchable ? "Yes" : "No" },
                  { label: "Invited by", value: p.invitedBy ? <UserCell user={{ id: p.invitedBy.id, name: p.invitedBy.name, avatarUrl: avatarUrl(p.invitedBy.avatarPath) ?? undefined }} size={22} /> : "—" },
                  { label: "Invited", value: `${format.number(p.counts.invited)} people` },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Progress" />
            <CardBody>
              <DescriptionList
                columns={2}
                items={[
                  { label: "Games", value: format.number(p.games) },
                  { label: "Wins", value: format.number(p.wins) },
                  { label: "Daily streak", value: `${p.streak} day${p.streak === 1 ? "" : "s"}` },
                  { label: "Best streak", value: `${p.bestStreak} day${p.bestStreak === 1 ? "" : "s"}` },
                  { label: "This season", value: p.season ? `${format.number(p.season.points)} points` : "Not played" },
                  { label: "Tournaments", value: format.number(p.counts.tournaments) },
                  {
                    label: "Club",
                    value: p.club ? (
                      <span className="flex items-center gap-1.5">
                        <Users className="size-3.5 text-muted" /> {p.club.name} <span className="text-xs text-muted">[{p.club.tag}]{p.club.role === "owner" ? " · owner" : ""}</span>
                      </span>
                    ) : (
                      "None"
                    ),
                  },
                ]}
              />
            </CardBody>
          </Card>
          {wallet && (
            <Card>
              <CardHeader title="Locker" />
              <CardBody className="space-y-4">
                <DescriptionList
                  columns={2}
                  items={[
                    { label: "Dice", value: lookName("dice", p.equipped.dice) },
                    { label: "Board", value: lookName("theme", p.equipped.theme) },
                    { label: "Frame", value: lookName("frame", p.equipped.frame) },
                    { label: "Title", value: lookName("title", p.equipped.title) },
                  ]}
                />
                <div>
                  <p className="text-xs text-muted">Items</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {Object.entries(p.items ?? {}).length ? (
                      Object.entries(p.items ?? {}).map(([k, n]) => (
                        <Badge key={k} tone="outline">
                          {itemName(k)} × {n}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-sm text-muted">None</span>
                    )}
                    {!!p.boostGames && <Badge tone="money">Boost: {p.boostGames} games left</Badge>}
                  </div>
                </div>
                <div>
                  <p className="text-xs text-muted">Bought or given looks</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {p.owned?.length ? (
                      p.owned.map((k) => (
                        <Badge key={k} tone="outline">
                          {lookLabel(k)}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-sm text-muted">None</span>
                    )}
                  </div>
                </div>
                {!!p.stash?.count && (
                  <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-text-2">
                    {p.stash.count} reward{p.stash.count === 1 ? "" : "s"} waiting in their stash: {format.number(p.stash.coins)} coins, {format.number(p.stash.gems)} gems.
                  </p>
                )}
              </CardBody>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-lg font-semibold text-text tabular">{value}</p>
    </div>
  );
}

function PlayerActions({ player: p }: { player: PlayerDetail }) {
  const can = useCan();
  const { data: me } = useMe();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [dialog, setDialog] = React.useState<null | "ban" | "mute" | "rename" | "wallet" | "items">(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: playerKeys.detail(p.id) }), qc.invalidateQueries({ queryKey: playerKeys.lists() })]);
  const name = p.name || "this player";

  if (me?.id === p.id) {
    // Owners can top up their own wallet (to try the shop, say); it's logged like any other change.
    const self = me.role.key === "owner" && can(P.WalletAdjust);
    return (
      <>
        <Button asChild>
          <Link href={staffHref(p.id)}>This is you</Link>
        </Button>
        {self && (
          <>
            <Button onClick={() => setDialog("wallet")}>
              <CoinsIcon />
              Adjust balance
            </Button>
            <Button onClick={() => setDialog("items")}>
              <Package />
              Give or take items
            </Button>
            {dialog === "wallet" && <WalletDialog player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
            {dialog === "items" && <ItemsDialog player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
          </>
        )}
      </>
    );
  }
  if (p.bot) {
    return (
      <Button disabled title="Bots play in friendly rooms. You can't ban, mute or pay them.">
        <Bot /> Game bot
      </Button>
    );
  }
  if (p.isStaff && me?.role.key !== "owner") {
    return (
      <Button asChild>
        <Link href={staffHref(p.id)}>
          <ShieldCheck /> Staff member
        </Link>
      </Button>
    );
  }

  const run = (opts: Parameters<typeof confirm>[0], call: (reason: string) => Promise<unknown>) =>
    void confirm({
      ...opts,
      action: async ({ reason }) => {
        await call(reason);
        await refresh();
      },
    });

  const menu = [can(P.PlayersEdit), can(P.PlayersBan), can(P.WalletAdjust)].some(Boolean);

  return (
    <>
      {can(P.PlayersBan) &&
        (p.bannedUntil ? (
          <Button onClick={() => run({ title: `Lift ${name}'s ban?`, description: "They can sign in and play again right away.", confirmLabel: "Lift ban", reason: {} }, (reason) => rpc("admin_player_unban", { p_id: p.id, p_reason: reason }))}>
            <Undo2 />
            Lift ban
          </Button>
        ) : (
          <Button variant="danger-ghost" onClick={() => setDialog("ban")}>
            <Ban />
            Ban
          </Button>
        ))}
      {can(P.WalletAdjust) && (
        <Button onClick={() => setDialog("wallet")}>
          <CoinsIcon />
          Adjust balance
        </Button>
      )}
      {menu && (
        <Menu>
          <MenuTrigger asChild>
            <Button size="icon" aria-label="More actions">
              <MoreHorizontal />
            </Button>
          </MenuTrigger>
          <MenuContent className="w-56">
            {can(P.WalletAdjust) && (
              <MenuItem icon={<Package />} onSelect={() => setDialog("items")}>
                Give or take items
              </MenuItem>
            )}
            {can(P.PlayersEdit) && (
              <MenuItem icon={<Pencil />} onSelect={() => setDialog("rename")}>
                Change name
              </MenuItem>
            )}
            {can(P.PlayersEdit) && p.avatarPath && (
              <MenuItem
                icon={<ImageOff />}
                onSelect={() =>
                  run(
                    { title: `Remove ${name}'s photo?`, description: "Their profile goes back to their initials. They can upload a new photo.", confirmLabel: "Remove photo", tone: "danger", reason: { required: true, minLength: 3 } },
                    (reason) => rpc("admin_player_photo_reset", { p_id: p.id, p_reason: reason }),
                  )
                }
              >
                Remove photo
              </MenuItem>
            )}
            {can(P.PlayersBan) && (
              <>
                <MenuSeparator />
                {p.mute ? (
                  <MenuItem icon={<MessageSquareOff />} onSelect={() => run({ title: `Unmute ${name}?`, description: "They can chat again right away.", confirmLabel: "Unmute", reason: {} }, (reason) => rpc("admin_player_unmute", { p_id: p.id, p_reason: reason }))}>
                    Unmute in chat
                  </MenuItem>
                ) : (
                  <MenuItem icon={<VolumeX />} onSelect={() => setDialog("mute")}>
                    Mute in chat
                  </MenuItem>
                )}
                <MenuItem
                  icon={<LogOut />}
                  onSelect={() => run({ title: `Sign ${name} out everywhere?`, description: "Every device is signed out. They can sign in again.", confirmLabel: "Sign out" }, () => rpc("admin_player_sign_out", { p_id: p.id }))}
                >
                  Sign out everywhere
                </MenuItem>
              </>
            )}
          </MenuContent>
        </Menu>
      )}

      {dialog === "ban" && <RestrictDialog kind="ban" player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === "mute" && <RestrictDialog kind="mute" player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === "rename" && <RenameDialog player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === "wallet" && <WalletDialog player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === "items" && <ItemsDialog player={p} open onOpenChange={(o) => !o && setDialog(null)} />}
    </>
  );
}
