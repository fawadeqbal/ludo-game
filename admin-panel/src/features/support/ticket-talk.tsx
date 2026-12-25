"use client";

import { Lock } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { cn } from "@/lib/utils";

import type { TicketDetail } from "./api";
import { Pictures } from "./pictures";
import { eventText, follows, isSeenByPlayer, type TicketMessage } from "./tickets";

/** Everything written in a ticket: the player on the left, the team on the right, notes in yellow. */
export function TicketTalk({ ticket: t }: { ticket: TicketDetail }) {
  const box = React.useRef<HTMLDivElement>(null);
  const atEnd = React.useRef(true);
  const count = t.messages.length;

  // A new message comes into view, unless someone scrolled up to read.
  React.useEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [count]);

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="h-[55dvh] min-h-72 overflow-y-auto overscroll-contain px-3 py-4 sm:px-4"
      role="log"
      aria-label="Messages"
      tabIndex={0}
    >
      <ol className="flex min-h-full flex-col justify-end gap-1.5">
        {t.messages.map((m, i) =>
          m.kind === "status" || m.kind === "assigned" ? (
            <li key={m.id} className="py-1.5 text-center text-xs text-muted">
              {eventText(m)} · <Time iso={m.at} />
            </li>
          ) : (
            <Message key={m.id} m={m} named={!follows(t.messages[i - 1], m)} />
          ),
        )}
        {isSeenByPlayer(t.messages, t.playerSeenAt) && <li className="text-right text-xs text-muted">Seen by the player</li>}
      </ol>
    </div>
  );
}

function Message({ m, named }: { m: TicketMessage; named: boolean }) {
  const ours = m.side === "staff";
  const note = m.kind === "note";
  return (
    <li className={cn("flex max-w-[85%] flex-col gap-1 sm:max-w-[75%]", ours ? "items-end self-end" : "items-start self-start", named && "mt-2")}>
      {named && (
        <span className="flex items-center gap-1 px-1 text-xs text-muted">
          {note && <Lock className="size-3 text-warn" aria-hidden />}
          <span className="font-medium text-text-2">{m.author ?? "Someone who left"}</span>
          {note && <span className="text-warn">wrote a note</span>} · <Time iso={m.at} />
        </span>
      )}
      {m.body && (
        <p
          dir="auto"
          className={cn(
            "rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap",
            note ? "border border-warn/30 bg-warn-soft text-text" : ours ? "bg-primary-solid text-primary-fg" : "bg-surface-2 text-text",
          )}
        >
          {m.body}
        </p>
      )}
      {m.files.length > 0 && <Pictures paths={m.files} />}
    </li>
  );
}
