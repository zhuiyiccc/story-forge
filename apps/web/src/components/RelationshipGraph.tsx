import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, Sparkles, UserCheck } from "lucide-react";
import type { CharacterItem } from "../types";

interface RelationshipGraphProps {
  characters: CharacterItem[];
}

interface NodePos {
  x: number;
  y: number;
}

interface GraphEdge {
  key: string;
  fromId: string;
  toId: string;
  label: string;
  bidirectional: boolean;
  reverseLabel?: string;
}

const WIDTH = 760;
const HEIGHT = 480;
const CX = WIDTH / 2;
const CY = HEIGHT / 2;

function roleStyle(char: CharacterItem): {
  fill: string;
  stroke: string;
  text: string;
  badge: string;
  label: string;
} {
  if (char.status === "dead") {
    return {
      fill: "#f5f5f4",
      stroke: "#78716c",
      text: "#57534e",
      badge: "bg-stone-200 text-stone-700",
      label: "已故/退场",
    };
  }
  switch (char.role) {
    case "protagonist":
      return {
        fill: "#fef3c7",
        stroke: "#d97706",
        text: "#78350f",
        badge: "bg-amber-100 text-amber-800",
        label: "主角",
      };
    case "antagonist":
      return {
        fill: "#ffe4e6",
        stroke: "#e11d48",
        text: "#881337",
        badge: "bg-rose-100 text-rose-800",
        label: "对手/反派",
      };
    case "major":
      return {
        fill: "#e0e7ff",
        stroke: "#4f46e5",
        text: "#312e81",
        badge: "bg-indigo-100 text-indigo-800",
        label: "核心群像",
      };
    case "supporting":
      return {
        fill: "#d1fae5",
        stroke: "#059669",
        text: "#065f46",
        badge: "bg-emerald-100 text-emerald-800",
        label: "配角",
      };
    default:
      return {
        fill: "#f5f5f4",
        stroke: "#a8a29e",
        text: "#44403c",
        badge: "bg-stone-100 text-stone-700",
        label: char.role || "龙套",
      };
  }
}

function computeInitialPositions(characters: CharacterItem[]): Record<string, NodePos> {
  const result: Record<string, NodePos> = {};
  if (characters.length === 0) return result;

  const protagonists = characters.filter((c) => c.role === "protagonist");
  const inner = characters.filter((c) => c.role === "major" || c.role === "antagonist");
  const outer = characters.filter(
    (c) => c.role !== "protagonist" && c.role !== "major" && c.role !== "antagonist",
  );

  // Place protagonist(s) near center
  if (protagonists.length === 1) {
    result[protagonists[0]!.id] = { x: CX, y: CY };
  } else {
    protagonists.forEach((c, i) => {
      const angle = (i / Math.max(1, protagonists.length)) * Math.PI * 2;
      result[c.id] = { x: CX + Math.cos(angle) * 55, y: CY + Math.sin(angle) * 45 };
    });
  }

  // Place major/antagonist on inner ring
  const innerRx = outer.length > 0 ? 185 : 225;
  const innerRy = outer.length > 0 ? 135 : 165;
  inner.forEach((c, i) => {
    const angle = -Math.PI / 2 + (i / Math.max(1, inner.length)) * Math.PI * 2;
    result[c.id] = {
      x: CX + Math.cos(angle) * innerRx,
      y: CY + Math.sin(angle) * innerRy,
    };
  });

  // Place supporting/minor on outer ring (staggered phase)
  const outerRx = 310;
  const outerRy = 195;
  outer.forEach((c, i) => {
    const angle = -Math.PI / 3 + (i / Math.max(1, outer.length)) * Math.PI * 2;
    result[c.id] = {
      x: CX + Math.cos(angle) * outerRx,
      y: CY + Math.sin(angle) * outerRy,
    };
  });

  return result;
}

export function RelationshipGraph({ characters }: RelationshipGraphProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [activeOnly, setActiveOnly] = useState(false);

  const visibleCharacters = useMemo(() => {
    if (!activeOnly) return characters;
    const filtered = characters.filter((c) => {
      const act = c.activityState ?? (c.status === "dead" ? "retired" : "active");
      return act === "active";
    });
    return filtered.length > 0 ? filtered : characters;
  }, [characters, activeOnly]);

  const [positions, setPositions] = useState<Record<string, NodePos>>(() =>
    computeInitialPositions(characters),
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    () => characters.find((c) => c.role === "protagonist")?.id ?? characters[0]?.id ?? null,
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);

  useEffect(() => {
    setPositions(computeInitialPositions(visibleCharacters));
    setSelectedId((prev) =>
      prev && visibleCharacters.some((c) => c.id === prev)
        ? prev
        : (visibleCharacters.find((c) => c.role === "protagonist")?.id ??
            visibleCharacters[0]?.id ??
            null),
    );
  }, [visibleCharacters]);

  const allCharById = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]);
  const allIdByRef = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of characters) {
      map.set(c.id, c.id);
      map.set(c.name, c.id);
      for (const alias of c.aliases) {
        map.set(alias, c.id);
      }
    }
    return map;
  }, [characters]);

  const charById = useMemo(
    () => new Map(visibleCharacters.map((c) => [c.id, c])),
    [visibleCharacters],
  );
  const idByRef = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of visibleCharacters) {
      map.set(c.id, c.id);
      map.set(c.name, c.id);
      for (const alias of c.aliases) {
        map.set(alias, c.id);
      }
    }
    return map;
  }, [visibleCharacters]);

  const edges = useMemo<GraphEdge[]>(() => {
    const directed = new Map<string, { fromId: string; toId: string; label: string }>();
    for (const c of visibleCharacters) {
      for (const [targetKey, rel] of Object.entries(c.relationships ?? {})) {
        const toId = idByRef.get(targetKey);
        if (!toId || toId === c.id) continue;
        directed.set(`${c.id}->${toId}`, { fromId: c.id, toId, label: rel });
      }
    }

    const merged: GraphEdge[] = [];
    const seenPairs = new Set<string>();
    for (const edge of directed.values()) {
      const pairKey = [edge.fromId, edge.toId].sort().join("::");
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      const rev = directed.get(`${edge.toId}->${edge.fromId}`);
      merged.push({
        key: pairKey,
        fromId: edge.fromId,
        toId: edge.toId,
        label: edge.label,
        bidirectional: Boolean(rev),
        reverseLabel: rev?.label,
      });
    }
    return merged;
  }, [visibleCharacters, idByRef]);

  const selectedChar = selectedId ? charById.get(selectedId) ?? null : null;

  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    if (!selectedId) return set;
    set.add(selectedId);
    for (const e of edges) {
      if (e.fromId === selectedId) set.add(e.toId);
      if (e.toId === selectedId) set.add(e.fromId);
    }
    return set;
  }, [edges, selectedId]);

  const clientToSvgCoords = (clientX: number, clientY: number): NodePos | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((clientX - rect.left) / rect.width) * WIDTH;
    const y = ((clientY - rect.top) / rect.height) * HEIGHT;
    return {
      x: Math.max(40, Math.min(WIDTH - 40, x)),
      y: Math.max(36, Math.min(HEIGHT - 36, y)),
    };
  };

  if (characters.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center text-sm text-stone-500">
        暂无角色档案，推进章节或导入设定后将自动生成交互式人物关系图谱。
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Interactive SVG canvas */}
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white p-4 lg:col-span-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-stone-900">
              交互式人物关系图谱（{visibleCharacters.length} 人 · {edges.length} 条关系）
            </h3>
            <p className="text-[11px] text-stone-500">
              点击任意人物节点高亮其关系网并查看详情，支持拖拽节点自由排布
            </p>
          </div>
          <div className="flex items-center gap-2">
            {characters.length > 20 && (
              <button
                type="button"
                onClick={() => setActiveOnly((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                  activeOnly
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"
                }`}
              >
                仅看活跃角色
              </button>
            )}
            <button
              type="button"
              onClick={() => setPositions(computeInitialPositions(visibleCharacters))}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-stone-600 hover:bg-stone-100"
            >
              <RotateCcw className="h-3 w-3" />
              重置布局
            </button>
          </div>
        </div>

        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="group"
          aria-label="人物关系图谱"
          data-testid="relationship-graph-svg"
          className="h-auto w-full select-none rounded-xl border border-stone-100 bg-stone-50/70 touch-none"
          onPointerMove={(e) => {
            if (!draggingId) return;
            const pt = clientToSvgCoords(e.clientX, e.clientY);
            if (!pt) return;
            setPositions((prev) => ({ ...prev, [draggingId]: pt }));
          }}
          onPointerUp={() => setDraggingId(null)}
          onPointerLeave={() => setDraggingId(null)}
        >
          {/* Edges */}
          {edges.map((edge) => {
            const a = positions[edge.fromId];
            const b = positions[edge.toId];
            if (!a || !b) return null;
            const isHighlighted =
              !selectedId || edge.fromId === selectedId || edge.toId === selectedId;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            // Subtle curve offset so overlapping lines stay legible
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.max(1, Math.hypot(dx, dy));
            const cx = mx - (dy / len) * 18;
            const cy = my + (dx / len) * 18;
            const shortLabel = edge.label.length > 10 ? `${edge.label.slice(0, 10)}…` : edge.label;

            return (
              <g key={edge.key} opacity={isHighlighted ? 1 : 0.2}>
                <path
                  d={`M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`}
                  fill="none"
                  stroke={isHighlighted && selectedId ? "#d97706" : "var(--sf-muted)"}
                  strokeWidth={isHighlighted && selectedId ? 2 : 1.3}
                  strokeDasharray={edge.bidirectional ? undefined : "5 3"}
                />
                {isHighlighted && (
                  <g transform={`translate(${(mx + cx) / 2}, ${(my + cy) / 2})`}>
                    <rect
                      x={-shortLabel.length * 5.2 - 6}
                      y={-10}
                      width={shortLabel.length * 10.4 + 12}
                      height={18}
                      rx={6}
                      fill="var(--sf-card)"
                      fillOpacity={0.94}
                      stroke="var(--sf-border)"
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={10}
                      fill="var(--sf-text)"
                    >
                      {shortLabel}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {visibleCharacters.map((char) => {
            const pos = positions[char.id];
            if (!pos) return null;
            const st = roleStyle(char);
            const isSelected = selectedId === char.id;
            const isConnected = !selectedId || connectedIds.has(char.id);
            const radius = char.role === "protagonist" ? 30 : char.role === "major" || char.role === "antagonist" ? 25 : 21;

            return (
              <g
                key={char.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                opacity={isConnected ? 1 : 0.35}
                tabIndex={0}
                role="button"
                aria-label={`${char.name}（${st.label}）`}
                aria-pressed={isSelected}
                className="cursor-grab active:cursor-grabbing"
                onFocus={() => setSelectedId(char.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedId(char.id);
                  }
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setSelectedId(char.id);
                  setDraggingId(char.id);
                }}
              >
                {isSelected && (
                  <circle
                    r={radius + 6}
                    fill="none"
                    stroke={st.stroke}
                    strokeWidth={2}
                    strokeOpacity={0.35}
                  />
                )}
                <circle
                  r={radius}
                  fill={st.fill}
                  stroke={st.stroke}
                  strokeWidth={isSelected ? 3 : 2}
                  strokeDasharray={char.status === "dead" ? "4 3" : undefined}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={radius >= 25 ? 12 : 11}
                  fontWeight={700}
                  fill={st.text}
                >
                  {char.name.slice(0, 4)}
                </text>
                <text
                  y={radius + 14}
                  textAnchor="middle"
                  fontSize={9.5}
                  fill="var(--sf-muted)"
                >
                  {st.label}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Legend */}
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> 主角
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" /> 核心群像
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> 对手/反派
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> 配角
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full border border-dashed border-stone-500 bg-stone-200" /> 已退场
          </span>
          <span className="ml-auto inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <svg width="16" height="6" aria-hidden="true">
                <line x1="0" y1="3" x2="16" y2="3" stroke="currentColor" strokeWidth="1.6" />
              </svg>
              双向关系
            </span>
            <span className="inline-flex items-center gap-1">
              <svg width="16" height="6" aria-hidden="true">
                <line x1="0" y1="3" x2="16" y2="3" stroke="currentColor" strokeWidth="1.6" strokeDasharray="4 2" />
              </svg>
              单向关系
            </span>
          </span>
        </div>
      </div>

      {/* Right inspector panel */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 lg:col-span-4">
        {selectedChar ? (
          <div className="space-y-3.5 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-base font-bold text-stone-900">{selectedChar.name}</h4>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${roleStyle(selectedChar).badge}`}
                  >
                    {roleStyle(selectedChar).label}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-stone-500">
                  位置：{selectedChar.location} · 最近出场：第 {selectedChar.lastAppearedChapter} 章
                </p>
              </div>
              <UserCheck className="h-4 w-4 shrink-0 text-stone-400" />
            </div>

            <div>
              <div className="font-semibold text-stone-700">当前目标</div>
              <p className="mt-0.5 leading-relaxed text-stone-600">{selectedChar.currentGoal}</p>
            </div>

            <div>
              <div className="font-semibold text-stone-700">性格底色 & 声线</div>
              <p className="mt-0.5 leading-relaxed text-stone-600">{selectedChar.personalityCore}</p>
              <p className="mt-1 rounded-lg bg-stone-50 px-2.5 py-1.5 text-[11px] text-stone-500">
                声线：{selectedChar.speechStyle}
              </p>
            </div>

            {selectedChar.coreFacts && selectedChar.coreFacts.length > 0 && (
              <div>
                <div className="flex items-center gap-1 font-semibold text-amber-800">
                  <Sparkles className="h-3.5 w-3.5" />
                  核心不可变设定
                </div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-stone-700">
                  {selectedChar.coreFacts.map((cf, idx) => (
                    <li key={idx}>{cf}</li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <div className="font-semibold text-stone-700">关联人物明细</div>
              {Object.keys(selectedChar.relationships ?? {}).length === 0 ? (
                <p className="mt-1 text-stone-400">暂无记录的直接人物关系</p>
              ) : (
                <div className="mt-1.5 space-y-1.5">
                  {Object.entries(selectedChar.relationships).map(([targetKey, desc]) => {
                    const resolvedId = allIdByRef.get(targetKey);
                    const target = resolvedId ? allCharById.get(resolvedId) : undefined;
                    if (target) {
                      return (
                        <button
                          key={targetKey}
                          type="button"
                          onClick={() => {
                            if (activeOnly && !charById.has(target.id)) {
                              setActiveOnly(false);
                            }
                            setSelectedId(target.id);
                          }}
                          className="block w-full rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-2 text-left transition hover:border-amber-300 hover:bg-amber-50/40"
                        >
                          <div className="font-semibold text-stone-800">→ {target.name}</div>
                          <div className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
                            {desc}
                          </div>
                        </button>
                      );
                    }
                    return (
                      <div
                        key={targetKey}
                        className="rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-2"
                      >
                        <div className="font-semibold text-stone-800">→ {targetKey}</div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
                          {desc}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-16 text-center text-xs text-stone-400">点击左侧节点查看角色详情</div>
        )}
      </div>
    </div>
  );
}
