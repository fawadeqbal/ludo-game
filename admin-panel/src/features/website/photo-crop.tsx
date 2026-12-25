"use client";

import { ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/controls";
import { cn } from "@/lib/utils";

import { clampCrop, cropSquare, fileProblem, PHOTO_MAX_BYTES, PHOTO_SIZE, startCrop, type Crop } from "./team";

/** A picture picked from this device, not uploaded yet. */
export interface Picked {
  img: HTMLImageElement;
  url: string;
  crop: Crop;
}

/** Reads a picked file. The browser turns phone photos the right way up. */
async function readPicture(file: File): Promise<Picked> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("That picture couldn't be opened. Try another one.");
  }
  return { img, url, crop: startCrop(img.naturalWidth, img.naturalHeight) };
}

/** The chosen square as a JPEG that fits the folder's limit. */
export async function toJpeg({ img, crop }: Picked): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PHOTO_SIZE;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("This browser can't prepare the photo. Try another browser.");
  const { left, top, size } = cropSquare(img.naturalWidth, img.naturalHeight, crop);
  g.fillStyle = "#fff"; // JPEG has no see-through parts
  g.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, left, top, size, size, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  for (const quality of [0.86, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
    if (blob && blob.size <= PHOTO_MAX_BYTES) return blob;
  }
  throw new Error("That photo couldn't be made small enough. Try another one.");
}

/**
 * The photo box: pick a picture, drag it so the face is in the square, zoom,
 * or take it away. Nothing is uploaded until the person is saved.
 */
export function PhotoField({ name, current, picked, onPick, onRemove }: { name: string; current: string | null; picked: Picked | null; onPick: (p: Picked) => void; onRemove: () => void }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const problem = fileProblem(file);
    setError(problem ?? null);
    if (problem) return;
    setBusy(true);
    try {
      onPick(await readPicture(file));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex flex-wrap items-center gap-4"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void pick(e.dataTransfer.files[0]);
      }}
    >
      {picked ? <CropBox picked={picked} onChange={(crop) => onPick({ ...picked, crop })} /> : <Avatar key={current ?? "none"} src={current} name={name || "?"} size={128} className="rounded-2xl" />}
      <div className="grid min-w-0 flex-1 basis-48 content-center gap-2">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={busy} onClick={() => input.current?.click()}>
            {picked || current ? <RefreshCw /> : <ImagePlus />} {picked || current ? "Change photo" : "Add a photo"}
          </Button>
          {(picked || current) && (
            <Button size="sm" variant="danger-ghost" onClick={onRemove}>
              <Trash2 /> Remove
            </Button>
          )}
        </div>
        <p className={cn("text-xs", error ? "text-bad" : "text-muted")} role={error ? "alert" : undefined}>
          {error ?? (picked ? "Drag the photo to move it, and zoom in with the slider." : "JPG, PNG or WebP, up to 20 MB. Without a photo, the page shows the person's initials.")}
        </p>
        {picked && (
          <input
            type="range"
            aria-label="Zoom"
            min={1}
            max={4}
            step={0.05}
            value={picked.crop.zoom}
            className="w-full max-w-56 accent-[var(--color-primary)]"
            onChange={(e) => onPick({ ...picked, crop: clampCrop(picked.img.naturalWidth, picked.img.naturalHeight, { ...picked.crop, zoom: Number(e.target.value) }) })}
          />
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = ""; // the same file can be picked again
        }}
      />
    </div>
  );
}

const BOX = 176;
/** Which way the picture moves for each arrow key, in screen pixels. */
const STEPS: Record<string, [number, number] | undefined> = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] };

function CropBox({ picked, onChange }: { picked: Picked; onChange: (c: Crop) => void }) {
  const { img, url, crop } = picked;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const { left, top, size } = cropSquare(w, h, crop);
  const scale = BOX / size; // screen pixels per picture pixel
  const drag = React.useRef<{ x: number; y: number; from: Crop } | null>(null);
  const move = (from: Crop, dx: number, dy: number) => onChange(clampCrop(w, h, { ...from, x: from.x - dx / scale / w, y: from.y - dy / scale / h }));

  return (
    <div
      role="group"
      aria-label="Position of the photo. Drag it, or use the arrow keys."
      tabIndex={0}
      className="relative shrink-0 cursor-grab touch-none overflow-hidden rounded-2xl bg-surface-3 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
      style={{ width: BOX, height: BOX }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, from: crop };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) move(d.from, e.clientX - d.x, e.clientY - d.y);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={(e) => {
        const step = STEPS[e.key];
        if (!step) return;
        e.preventDefault();
        move(crop, step[0], step[1]);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture from this device, not a site file */}
      <img src={url} alt="" draggable={false} className="pointer-events-none absolute max-w-none select-none" style={{ width: w * scale, height: h * scale, left: -left * scale, top: -top * scale }} />
    </div>
  );
}
