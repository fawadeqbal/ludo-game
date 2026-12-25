/** The rules of the website's team page that the panel checks as you type. The database checks them again (0086_site_team.sql). */

export const LIMITS = { name: 60, role: 80, intro: 200, bio: 5000, slug: 60, links: 6, linkLabel: 30 } as const;

/** Photos are saved as a square JPEG this many pixels wide, so a page of them stays light on a phone. */
export const PHOTO_SIZE = 800;
/** The biggest file Storage takes (the "team" folder's limit). */
export const PHOTO_MAX_BYTES = 1024 * 1024;
/** The biggest picture you can pick. It's made smaller in the browser before it's uploaded. */
export const PICK_MAX_BYTES = 20 * 1024 * 1024;

/** "Haroon Iqbal" → "haroon-iqbal". Empty when the name has no Latin letters or numbers. */
export const slugFrom = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, LIMITS.slug)
    .replace(/^-+|-+$/g, "");

export function slugProblem(slug: string, others: string[]): string | undefined {
  if (!slug) return "Add an address in small letters, like haroon-iqbal.";
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return "Use small letters, numbers and single dashes, like haroon-iqbal.";
  if (others.includes(slug)) return "Someone else on the team has this address.";
  return undefined;
}

export function linkProblem(l: { label: string; url: string }): string | undefined {
  if (!l.label.trim()) return "Give the link a name, like Facebook.";
  if (!/^https:\/\/[^\s<>"]+$/.test(l.url.trim())) return "The link must start with https:// and have no spaces.";
  return undefined;
}

/** Why a picked file can't be used, or undefined. */
export function fileProblem(f: { type: string; size: number }): string | undefined {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return "Choose a JPG, PNG or WebP picture.";
  if (f.size > PICK_MAX_BYTES) return "That picture is over 20 MB. Choose a smaller one.";
  return undefined;
}

/** Which part of a picture shows: `x` and `y` are the middle of the square (0 to 1), `zoom` 1 is the whole short side. */
export interface Crop {
  x: number;
  y: number;
  zoom: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Keeps the square inside the picture. */
export function clampCrop(w: number, h: number, c: Crop): Crop {
  const zoom = clamp(c.zoom, 1, 4);
  const half = Math.min(w, h) / zoom / 2;
  return { zoom, x: clamp(c.x, half / w, 1 - half / w), y: clamp(c.y, half / h, 1 - half / h) };
}

/** The square to cut out of a w × h picture, in its own pixels. */
export function cropSquare(w: number, h: number, c: Crop) {
  const k = clampCrop(w, h, c);
  const size = Math.min(w, h) / k.zoom;
  return { left: k.x * w - size / 2, top: k.y * h - size / 2, size };
}

/** Faces are usually in the upper half, so a tall photo starts a little above its middle. */
export const startCrop = (w: number, h: number): Crop => clampCrop(w, h, { x: 0.5, y: h > w ? 0.4 : 0.5, zoom: 1 });

/** The list with one person moved up (-1) or down (1). */
export function moved(ids: string[], id: string, by: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
