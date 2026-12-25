"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { useCan } from "@/features/auth/session";
import { rpc } from "@/lib/api/client";
import { P } from "@/lib/permissions";
import { supabase } from "@/lib/supabase";

import type { TicketMessage, TicketPriority, TicketStatus, TicketTopic } from "./tickets";

export interface TicketRow {
  id: number;
  topic: TicketTopic;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  userId: string;
  name: string;
  guest: boolean;
  avatarPath: string | null;
  assignedTo: string | null;
  assignedName: string | null;
  createdAt: string;
  lastAt: string;
  /** Since when the player waits for an answer, or null when they don't. */
  needsReplySince: string | null;
  last: { side: "player" | "staff"; line: string } | null;
}

export interface Tickets {
  counts: { waitingForUs: number; waitingForPlayer: number; mine: number; unassigned: number; active: number; resolvedWeek: number };
  rows: TicketRow[];
}

export interface TicketDetail extends TicketRow {
  /** The app and phone it was written on, when known. */
  app: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  playerSeenAt: string | null;
  email: string | null;
  joinedAt: string | null;
  lastSeenAt: string | null;
  otherTickets: number;
  messages: TicketMessage[];
}

export interface TicketStaff {
  id: string;
  name: string;
  role: string;
}

export const ticketKeys = {
  all: ["support"] as const,
  lists: ["support", "list"] as const,
  badge: ["support", "badge"] as const,
  staff: ["support", "staff"] as const,
  detail: (id: number) => ["support", "ticket", id] as const,
};

export const ticketHref = (id: number | string) => `/support/view/?id=${id}`;
/** Every ticket of one player. */
export const ticketsOfHref = (playerId: string) => `/support/?status=all&q=${playerId}`;

// Realtime brings every change at once. The slow refresh is for when it can't connect.
const SLOWLY = 60_000;

export const useTickets = (f: { status: string; who: string; topic: string; q: string }) =>
  useQuery({
    queryKey: [...ticketKeys.lists, f],
    queryFn: ({ signal }) => rpc<Tickets>("admin_tickets_list", { p_status: f.status, p_who: f.who, p_topic: f.topic, p_q: f.q }, { signal }),
    refetchInterval: SLOWLY,
    placeholderData: (old) => old,
  });

export const useTicket = (id: number) =>
  useQuery({ queryKey: ticketKeys.detail(id), queryFn: ({ signal }) => rpc<TicketDetail>("admin_ticket_get", { p_id: id }, { signal }), enabled: id > 0, refetchInterval: SLOWLY });

export const useTicketStaff = (enabled: boolean) => useQuery({ queryKey: ticketKeys.staff, queryFn: ({ signal }) => rpc<TicketStaff[]>("admin_ticket_staff", undefined, { signal }), enabled });

/** How many players wait for an answer, for the menu. */
export function useTicketsBadge() {
  const can = useCan();
  return useQuery({ queryKey: ticketKeys.badge, queryFn: ({ signal }) => rpc<number>("admin_tickets_badge", undefined, { signal }), enabled: can(P.TicketsView), refetchInterval: SLOWLY, retry: false });
}

/**
 * Listens for changes in tickets and refreshes what is on the screen. The
 * message itself never comes this way: only which ticket changed, and only to
 * staff who may see tickets. Used once, around every page.
 */
export function useTicketsLive() {
  const qc = useQueryClient();
  const on = useCan()(P.TicketsView);
  React.useEffect(() => {
    if (!on) return;
    let missed = false;
    const refresh = (id?: number) => {
      void qc.invalidateQueries({ queryKey: ticketKeys.lists });
      void qc.invalidateQueries({ queryKey: ticketKeys.badge });
      void qc.invalidateQueries({ queryKey: id ? ticketKeys.detail(id) : ["support", "ticket"] });
    };
    const channel = supabase()
      .channel("support-staff")
      .on("postgres_changes", { event: "*", schema: "public", table: "support_live", filter: "side=eq.staff" }, (change) => refresh((change.new as { ticket_id?: number }).ticket_id))
      .subscribe((state) => {
        if (state !== "SUBSCRIBED") missed = true;
        // Back after a break: something may have happened meanwhile.
        else if (missed) {
          missed = false;
          refresh();
        }
      });
    return () => void supabase().removeChannel(channel);
  }, [on, qc]);
}
