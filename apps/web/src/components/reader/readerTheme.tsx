import type {
  FontSize,
  ReadingLeading,
  ReadingTheme,
  ReadingWidth,
} from "../../types";

export interface ReaderPalette {
  bg: string;
  card: string;
  surface: string;
  header: string;
  text: string;
  muted: string;
  border: string;
  hover: string;
  activeTab: string;
  accentText: string;
  themeColorHex: string;
}

export const THEME_CLASSES: Record<ReadingTheme, ReaderPalette> = {
  light: {
    bg: "bg-[#faf8f4]",
    card: "bg-white",
    surface: "bg-stone-100/80",
    header: "bg-[#faf8f4]/92",
    text: "text-stone-900",
    muted: "text-stone-500",
    border: "border-stone-200/90",
    hover: "hover:bg-stone-900/5",
    activeTab: "bg-stone-900 text-amber-50 shadow-xs",
    accentText: "text-amber-700",
    themeColorHex: "#faf8f4",
  },
  sepia: {
    bg: "bg-[#f4ecd8]",
    card: "bg-[#fbf6ea]",
    surface: "bg-[#eadec5]/75",
    header: "bg-[#f4ecd8]/92",
    text: "text-[#3a2e1f]",
    muted: "text-[#7a674f]",
    border: "border-[#dfd0b2]",
    hover: "hover:bg-[#3a2e1f]/6",
    activeTab: "bg-[#3a2e1f] text-[#fbf6ea] shadow-xs",
    accentText: "text-[#92400e]",
    themeColorHex: "#f4ecd8",
  },
  dark: {
    bg: "bg-[#141210]",
    card: "bg-[#1c1917]",
    surface: "bg-[#26221f]",
    header: "bg-[#141210]/92",
    text: "text-stone-100",
    muted: "text-stone-400",
    border: "border-stone-800/90",
    hover: "hover:bg-white/6",
    activeTab: "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/30",
    accentText: "text-amber-400",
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
