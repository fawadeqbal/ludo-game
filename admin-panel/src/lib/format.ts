import { formatDistanceToNowStrict, format as fmt } from "date-fns";

const nf = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const pkr = new Intl.NumberFormat("en-US", { style: "currency", currency: "PKR", maximumFractionDigits: 0 });
const pct = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

/** Formatting in one place so every screen shows numbers, money and time the same way. */
export const format = {
  number: (n: number | null | undefined) => (n == null ? "—" : nf.format(n)),
  /**
   * Big balances the way games show them: exact up to 999,999, then 1.2M, 34.5M, 106M, 1.2B, 5T.
   * Rounds down, so a player at 1,999,999 never reads as 2M.
   */
  short: (n: number | null | undefined) => {
    if (n == null) return "—";
    const v = Math.trunc(n), a = Math.abs(v);
    if (a < 1_000_000) return nf.format(v);
    const [d, u] = a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : [1e6, "M"];
    const x = a / d, t = x >= 100 ? Math.floor(x) : Math.floor(x * 10) / 10;
    return `${v < 0 ? "-" : ""}${t}${u}`;
  },
  /** Like short, with a + on gains. */
  signedShort: (n: number) => (n > 0 ? `+${format.short(n)}` : format.short(n)),
  compact: (n: number | null | undefined) => (n == null ? "—" : n >= 10_000 ? compact.format(n) : nf.format(n)),
  usd: (n: number | null | undefined) => (n == null ? "—" : usd.format(n)),
  usdRound: (n: number | null | undefined) => (n == null ? "—" : n >= 1000 ? usd0.format(n) : usd.format(n)),
  cents: (c: number | null | undefined) => (c == null ? "—" : usd.format(c / 100)),
  /** Whole rupees → "PKR 2,800". */
  pkr: (n: number | null | undefined) => (n == null ? "—" : pkr.format(n)),
  /** Minor units in any currency → "PKR 1,397" / "$4.99" (decimals only when there are any). */
  money: (minor: number | null | undefined, currency: string) => {
    if (minor == null) return "—";
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(minor / 100);
    } catch {
      return `${currency} ${nf.format(minor / 100)}`;
    }
  },
  percent: (n: number | null | undefined) => (n == null ? "—" : pct.format(n)),
  signed: (n: number) => (n > 0 ? `+${nf.format(n)}` : nf.format(n)),
  date: (iso: string | null | undefined) => (iso ? fmt(new Date(iso), "d MMM yyyy") : "—"),
  dateTime: (iso: string | null | undefined) => (iso ? fmt(new Date(iso), "d MMM yyyy, HH:mm") : "—"),
  time: (iso: string | null | undefined) => (iso ? fmt(new Date(iso), "HH:mm:ss") : "—"),
  ago: (iso: string | null | undefined) => (iso ? `${formatDistanceToNowStrict(new Date(iso))} ago` : "—"),
  until: (iso: string | null | undefined) => (iso ? `in ${formatDistanceToNowStrict(new Date(iso))}` : "—"),
  /** "3 hours ago" or "in 2 days", whichever side of now it is. */
  relative: (iso: string | null | undefined) => (!iso ? "—" : new Date(iso).getTime() > Date.now() ? `in ${formatDistanceToNowStrict(new Date(iso))}` : `${formatDistanceToNowStrict(new Date(iso))} ago`),
  duration: (seconds: number | null | undefined) => {
    if (seconds == null) return "—";
    const s = Math.round(seconds);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  },
  /** "GOOGLE_PLAY" → "Google Play" */
  enum: (v: string | null | undefined) =>
    v
      ? v
          .toLowerCase()
          .split("_")
          .map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
          .join(" ")
          .replace("Jazzcash", "JazzCash")
          .replace("Google play", "Google Play")
          .replace("App store", "App Store")
          .replace("Non vip", "Non-VIP")
          .replace(/^Vip$/, "VIP")
      : "—",
  initials: (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?",
};

export const flag = (cc: string | null | undefined): string =>
  cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "🌍";

const lang = new Intl.DisplayNames(["en"], { type: "language" });
/** "ur" → "Urdu". */
export const langName = (l: string) => {
  if (!/^[a-z]{2}$/.test(l)) return "Unknown";
  try {
    return lang.of(l) ?? l;
  } catch {
    return l;
  }
};
