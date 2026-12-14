import type { FontSize, ReadingTheme } from "../../types";

export interface ReaderPalette {
  bg: string;
  card: string;
  text: string;
  muted: string;
  border: string;
}

export const THEME_CLASSES: Record<ReadingTheme, ReaderPalette> = {
  light: {
    bg: "bg-stone-50",
    card: "bg-white",
    text: "text-stone-900",
    muted: "text-stone-500",
    border: "border-stone-200",
  },
  sepia: {
    bg: "bg-[#f4ecd8]",
    card: "bg-[#fbf6ea]",
    text: "text-[#3d3122]",
    muted: "text-[#7c6a53]",
    border: "border-[#e3d5b8]",
  },
  dark: {
    bg: "bg-stone-950",
    card: "bg-stone-900",
    text: "text-stone-100",
    muted: "text-stone-400",
    border: "border-stone-800",
  },
};

export const FONT_SIZE_CLASS: Record<FontSize, string> = {
  sm: "text-[16px]",
  md: "text-[18px]",
  lg: "text-[20px]",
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
