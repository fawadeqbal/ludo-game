"use client";

import * as React from "react";

import { ErrorState } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCan } from "@/features/auth/session";
import { P } from "@/lib/permissions";

import { useEconomy, type Economy } from "./api";

/** Loads the economy once and hands it to the page; shows the loading and error states the same way everywhere. */
export function EconomyGate({ children }: { children: (e: Economy, canEdit: boolean) => React.ReactNode }) {
  const q = useEconomy();
  const can = useCan();
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-96" />;
  return <>{children(q.data, can(P.EconomyEdit))}</>;
}

/** A whole-number box. Empty means "none". */
export function NumInput({ value, onChange, min = 0, max, placeholder = "None", ...rest }: { value: string; onChange: (v: string) => void; min?: number; max?: number; placeholder?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "min" | "max">) {
  return <Input type="number" inputMode="numeric" min={min} max={max} step={1} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="tabular" {...rest} />;
}

export function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Reason" optional hint="Saved in the audit log with the change.">
      <Input value={value} onChange={(e) => onChange(e.target.value)} maxLength={200} placeholder="e.g. Holiday event" />
    </Field>
  );
}

/** The edit dialog every economy screen uses: fields, a reason for the audit log, Cancel and Save. */
export function EditDialog({
  title,
  description,
  onClose,
  onSave,
  saving,
  canSave = true,
  saveLabel = "Save",
  reason,
  onReason,
  size,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
  canSave?: boolean;
  saveLabel?: string;
  reason: string;
  onReason: (v: string) => void;
  size?: "lg";
  children: React.ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size={size}
        title={title}
        description={description}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} disabled={!canSave} onClick={onSave}>
              {saveLabel}
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave && !saving) onSave();
          }}
        >
          {children}
          <ReasonField value={reason} onChange={onReason} />
          <button type="submit" hidden />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Odds as the game shows them: a weight out of the box's total, as a percent. */
export const pct = (w: number, total: number) => (total > 0 ? `${Number(((w * 100) / total).toFixed(1))}%` : "—");
