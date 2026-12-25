import type {
  FontSize,
  ReadingLeading,
  ReadingTheme,
  ReadingWidth,
} from "../../types";

export interface ReaderPalette {
  bg: string;
  card: string;
  cardGlass: string;
  surface: string;
  elevatedSurface: string;
  header: string;
  text: string;
  muted: string;
  border: string;
  hover: string;
  activeTab: string;
  activeSegBtn: string;
  primaryBtn: string;
  accentBtn: string;
  accentPillActive: string;
  accentText: string;
  themeColorHex: string;
}

export const THEME_CLASSES: Record<ReadingTheme, ReaderPalette> = {
  light: {
    bg: "bg-[#faf8f4]",
    card: "bg-white",
    cardGlass: "bg-white/95",
    surface: "bg-stone-100/80",
    elevatedSurface: "bg-stone-900 text-white",
    header: "bg-[#faf8f4]/92",
    text: "text-stone-900",
    muted: "text-stone-600",
    border: "border-stone-200/90",
    hover: "hover:bg-stone-900/5",
    activeTab: "bg-stone-900 text-amber-50 shadow-xs",
    activeSegBtn: "bg-stone-900 text-amber-50 shadow-2xs",
    primaryBtn: "bg-stone-900 text-amber-50 hover:bg-stone-800",
    accentBtn: "bg-amber-700 text-white hover:bg-amber-800",
    accentPillActive: "border-amber-700 bg-amber-700 text-white shadow-2xs",
    accentText: "text-amber-700",
    themeColorHex: "#faf8f4",
  },
  sepia: {
    bg: "bg-[#f4ecd8]",
    card: "bg-[#fbf6ea]",
    cardGlass: "bg-[#fbf6ea]/95",
    surface: "bg-[#eadec5]/75",
    elevatedSurface: "bg-[#3a2e1f] text-[#fbf6ea]",
    header: "bg-[#f4ecd8]/92",
    text: "text-[#3a2e1f]",
    muted: "text-[#6b5943]",
    border: "border-[#dfd0b2]",
    hover: "hover:bg-[#3a2e1f]/6",
    activeTab: "bg-[#3a2e1f] text-[#fbf6ea] shadow-xs",
    activeSegBtn: "bg-[#3a2e1f] text-[#fbf6ea] shadow-2xs",
    primaryBtn: "bg-[#3a2e1f] text-[#fbf6ea] hover:bg-[#2c2216]",
    accentBtn: "bg-[#92400e] text-[#fbf6ea] hover:bg-[#78350f]",
    accentPillActive: "border-[#92400e] bg-[#92400e] text-[#fbf6ea] shadow-2xs",
    accentText: "text-[#92400e]",
    themeColorHex: "#f4ecd8",
  },
  dark: {
    bg: "bg-[#141210]",
    card: "bg-[#1c1917]",
    cardGlass: "bg-[#1c1917]/95",
    surface: "bg-[#26221f]",
    elevatedSurface: "bg-[#2e2925] text-stone-100 ring-1 ring-amber-400/25",
    header: "bg-[#141210]/92",
    text: "text-stone-100",
    muted: "text-stone-400",
    border: "border-stone-800/90",
    hover: "hover:bg-white/6",
    activeTab: "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/30",
    activeSegBtn: "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35 shadow-2xs",
    primaryBtn: "bg-stone-100 text-stone-950 hover:bg-white",
    accentBtn: "bg-amber-500 text-stone-950 hover:bg-amber-400",
    accentPillActive: "border-amber-500 bg-amber-500 text-stone-950 shadow-2xs",
    accentText: "text-amber-300",
    themeColorHex: "#141210",
  },
};

export const FONT_SIZE_CLASS: Record<FontSize, string> = {
  sm: "text-[16px]",
  md: "text-[18px]",
  lg: "text-[20px]",
};

export const READING_WIDTH_CLASS: Record<ReadingWidth, string> = {
  narrow: "max-w-[60ch]",
  standard: "max-w-[72ch]",
  wide: "max-w-[86ch]",
};

export const READING_LEADING_CLASS: Record<ReadingLeading, string> = {
  compact: "reader-leading-compact",
  comfortable: "reader-leading-comfortable",
  relaxed: "reader-leading-relaxed",
};

export const SPEECH_RATES = [0.8, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

export function renderParagraphWithHighlight(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const tokens = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return text;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="rounded bg-amber-300/85 px-0.5 text-stone-950">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}
