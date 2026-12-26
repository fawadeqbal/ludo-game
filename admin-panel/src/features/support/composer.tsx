"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckCheck, ChevronDown, ImagePlus, Lock, Send, Wrench, X } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useCan } from "@/features/auth/session";
import { rpc } from "@/lib/api/client";
import { P } from "@/lib/permissions";
import { cn } from "@/lib/utils";

import { ticketKeys, type TicketDetail } from "./api";
import { toPicture, uploadPicture } from "./pictures";
import { LIMITS, pictureProblem } from "./tickets";

/** A picture that isn't sent yet. `path` is where it's stored, once it is, so trying again goes on where it stopped. */
interface Draft {
  id: string;
  jpeg: Blob;
  url: string;
  path?: string;
}

type Then = "waiting" | "in_progress" | "resolved";

/** Where staff write: an answer to the player, or a note only the team sees. */
export function Composer({ ticket: t }: { ticket: TicketDetail }) {
  const can = useCan();
  const qc = useQueryClient();
  const input = React.useRef<HTMLInputElement>(null);
  const [mode, setMode] = React.useState<"answer" | "note">("answer");
  const [text, setText] = React.useState("");
  const [pictures, setPictures] = React.useState<Draft[]>([]);
  const [busy, setBusy] = React.useState(false);
  // One id for each message, kept while it's tried again, so that it's never sent twice.
  const request = React.useRef<string | null>(null);
  const note = mode === "note" || t.status === "closed";
  const ready = !busy && (!!text.trim() || pictures.length > 0);

  const urls = React.useRef(new Set<string>());
  React.useEffect(() => {
    const made = urls.current;
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const add = async (picked: Iterable<File>) => {
    let count = pictures.length;
    for (const file of picked) {
      const problem = pictureProblem(file, count);
      if (problem) {
        toast.error(problem);
        break;
      }
      try {
        const jpeg = await toPicture(file);
        const url = URL.createObjectURL(jpeg);
        urls.current.add(url);
        setPictures((old) => [...old, { id: crypto.randomUUID(), jpeg, url }]);
        count++;
      } catch (e) {
        toast.error((e as Error).message);
      }
    }
  };

  const send = async (then: Then) => {
    if (!ready) return;
    setBusy(true);
    try {
      const files: string[] = [];
      for (const p of pictures) files.push((p.path ??= await uploadPicture(p.jpeg)));
      request.current ??= crypto.randomUUID();
      await rpc("admin_ticket_reply", { p_id: t.id, p_body: text.trim(), p_files: files, p_note: note, p_then: then, p_request: request.current });
      request.current = null;
      setText("");
      setPictures([]);
      await qc.invalidateQueries({ queryKey: ticketKeys.all });
    } catch (e) {
      toast.error((e as Error).message ?? "It didn't send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={cn("space-y-2 border-t border-line p-3 sm:p-4", note && "bg-warn-soft/40")}
      onSubmit={(e) => {
        e.preventDefault();
        void send("waiting");
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void add(e.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {t.status !== "closed" && (
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "answer", label: "Answer the player" },
              { value: "note", label: "Note for the team" },
            ]}
          />
        )}
        {note && (
          <span className="flex items-center gap-1 text-xs text-warn">
            <Lock className="size-3" /> {t.status === "closed" ? "This ticket is closed. You can still leave a note for the team." : "The player never sees notes."}
          </span>
        )}
      </div>
      <Textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          request.current = null;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send("waiting");
          }
        }}
        onPaste={(e) => {
          if (!e.clipboardData.files.length) return;
          e.preventDefault();
          void add(e.clipboardData.files);
        }}
        disabled={busy}
        rows={3}
        maxLength={LIMITS.body}
        placeholder={note ? "What should the team know?" : `Write to ${t.name}`}
        aria-label={note ? "Note for the team" : "Your answer"}
      />
      {pictures.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {pictures.map((p) => (
            <li key={p.id} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- a picture on this device */}
              <img src={p.url} alt="" className="size-16 rounded-lg border border-line object-cover" />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPictures((old) => old.filter((x) => x.id !== p.id));
                  request.current = null;
                }}
                className="absolute -top-1.5 -right-1.5 rounded-full border border-line bg-surface p-0.5 text-muted shadow-card hover:text-text"
                aria-label="Remove picture"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <Button size="sm" variant="ghost" disabled={busy || pictures.length >= LIMITS.pictures} onClick={() => input.current?.click()}>
          <ImagePlus /> Add picture
        </Button>
        <span className="ml-auto hidden text-xs text-muted sm:inline">Ctrl + Enter sends</span>
        <div className="ml-auto flex sm:ml-0">
          <Button type="submit" variant="primary" disabled={!ready} loading={busy} className={cn(!note && "rounded-r-none")}>
            {!busy && <Send />} {note ? "Save note" : "Send"}
          </Button>
          {!note && (
            <Menu>
              <MenuTrigger asChild>
                <Button variant="primary" size="icon" disabled={!ready} className="rounded-l-none border-l border-white/20" aria-label="Other ways to send">
                  <ChevronDown />
                </Button>
              </MenuTrigger>
              <MenuContent className="w-64">
                <MenuItem icon={<Wrench />} onSelect={() => void send("in_progress")}>
                  Send, we still have to do something
                </MenuItem>
                {can(P.TicketsClose) && (
                  <MenuItem icon={<CheckCheck />} onSelect={() => void send("resolved")}>
                    Send and mark as resolved
                  </MenuItem>
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>
    </form>
  );
}
