"use client";

import { useQuery } from "@tanstack/react-query";
import { ImageOff } from "lucide-react";
import * as React from "react";

import { Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";

import { fitted, PICTURE_MAX_BYTES } from "./tickets";

const files = () => supabase().storage.from("support");

/** Makes a picked picture a JPEG of a sensible size. This also takes out where a phone photo was taken. */
export async function toPicture(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error("That picture couldn't be opened. Try another one.");
    });
    const { width, height } = fitted(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("This browser can't prepare the picture. Try another browser.");
    g.fillStyle = "#fff"; // JPEG has no see-through parts
    g.fillRect(0, 0, width, height);
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, width, height);
    for (const quality of [0.86, 0.6]) {
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
      if (blob && blob.size <= PICTURE_MAX_BYTES) return blob;
    }
    throw new Error("That picture couldn't be made small enough. Try another one.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Stores one picture for a ticket and says where. */
export async function uploadPicture(jpeg: Blob): Promise<string> {
  const path = `staff/${crypto.randomUUID()}.jpg`;
  const { error } = await files().upload(path, jpeg, { contentType: "image/jpeg" });
  if (error) throw new Error("The picture didn't upload. Try again.");
  return path;
}

/** The pictures of one message. The folder is private: staff see them through links that stop working after an hour. */
export function Pictures({ paths }: { paths: string[] }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const q = useQuery({
    queryKey: ["support-pictures", paths],
    staleTime: 30 * 60_000,
    refetchInterval: 50 * 60_000,
    queryFn: async () => {
      const { data, error } = await files().createSignedUrls(paths, 3600);
      if (error) throw error;
      return data.map((d) => d.signedUrl || null);
    },
  });
  return (
    <div className="flex flex-wrap gap-1.5">
      {paths.map((path, i) => {
        const url = q.data?.[i];
        if (!q.data && !q.error) return <Skeleton key={path} className="size-24 rounded-lg" />;
        return url ? (
          <button key={path} type="button" onClick={() => setOpen(url)} className="overflow-hidden rounded-lg border border-line bg-surface" aria-label={`Open picture ${i + 1} of ${paths.length}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a private link, nothing for next/image to do */}
            <img src={url} alt="" className="size-24 object-cover" loading="lazy" />
          </button>
        ) : (
          <span key={path} className="flex size-24 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-surface text-xs text-muted">
            <ImageOff className="size-4" /> Gone
          </span>
        );
      })}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        {open && (
          <DialogContent size="lg" title="Picture">
            {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
            <img src={open} alt="The picture in the message" className="mx-auto max-h-[70dvh] rounded-lg" />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
