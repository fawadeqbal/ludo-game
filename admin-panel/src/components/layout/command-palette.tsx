"use client";

import { Command } from "cmdk";
import { User } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useCan } from "@/features/auth/session";
import { NAV } from "@/lib/nav";

/** ⌘K: jump to any screen. */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const can = useCan();
  const [q, setQ] = React.useState("");

  const go = (href: string) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };

  const pages = NAV.flatMap((g) => g.items.filter((i) => can(i.permission)).map((i) => ({ ...i, group: g.label })));

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <D.Content className="fixed top-[15vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-surface shadow-pop animate-in">
          <D.Title className="sr-only">Search</D.Title>
          <D.Description className="sr-only">Go to a page</D.Description>
          <Command shouldFilter={false} label="Search" className="flex flex-col">
            <Command.Input
              value={q}
              onValueChange={setQ}
              autoFocus
              placeholder="Type a page…"
              className="h-12 border-b border-line bg-transparent px-4 text-sm text-text outline-none placeholder:text-muted"
            />
            <Command.List className="max-h-[50vh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted">No matches</Command.Empty>
              <Command.Group heading="Pages" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted">
                {pages
                  .filter((p) => !q || p.label.toLowerCase().includes(q.toLowerCase()) || p.group.toLowerCase().includes(q.toLowerCase()))
                  .map((p) => (
                    <Command.Item key={p.href} value={`page-${p.href}`} onSelect={() => go(p.href)} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-sm text-text data-[selected=true]:bg-surface-2">
                      <p.icon className="size-4 text-muted" />
                      {p.label}
                      <span className="ml-auto text-xs text-muted">{p.group}</span>
                    </Command.Item>
                  ))}
                <Command.Item value="page-account" onSelect={() => go("/account")} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-sm text-text data-[selected=true]:bg-surface-2">
                  <User className="size-4 text-muted" />
                  Your account & security
                </Command.Item>
              </Command.Group>
            </Command.List>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
