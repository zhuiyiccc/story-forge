import { useMemo, useState } from "react";
import { Edit3, Plus, Save, Search, Trash2, X } from "lucide-react";
import { api } from "../../api";
import { confirmDialog } from "../../utils/appFeedback";
import type { CharacterItem } from "../../types";

interface CharactersEditorPanelProps {
  slug: string;
  characters: CharacterItem[];
  onSaved: (nextCharacters: CharacterItem[]) => void;
}

function splitLinesOrTokens(text: string): string[] {
  return text
    .split(/[\n、，,;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function CharactersEditorPanel({
  slug,
  characters,
  onSaved,
}: CharactersEditorPanelProps) {
  const [charFilter, setCharFilter] = useState<"all" | "active" | "dormant" | "retired">("all");
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CharacterItem | null>(null);
  const [newInvInput, setNewInvInput] = useState("");
  const [newCoreFactInput, setNewCoreFactInput] = useState("");
  const [newKnownFactInput, setNewKnownFactInput] = useState("");
  const [newRelTarget, setNewRelTarget] = useState("");
  const [newRelDesc, setNewRelDesc] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return characters.filter((c) => {
      const act = c.activityState ?? (c.status === "dead" ? "retired" : "active");
      if (charFilter !== "all" && act !== charFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.faction ?? "").toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.inventory.some((it) => it.toLowerCase().includes(q))
      );
    });
  }, [characters, charFilter, search]);

  const startEdit = (c: CharacterItem) => {
    setEditingId(c.id);
    setDraft({
      ...c,
      aliases: [...(c.aliases ?? [])],
      voiceSamples: [...(c.voiceSamples ?? [])],
      inventory: [...(c.inventory ?? [])],
      archivedItems: [...(c.archivedItems ?? [])],
      coreFacts: [...(c.coreFacts ?? [])],
      knownFacts: [...(c.knownFacts ?? [])],
      relationships: { ...(c.relationships ?? {}) },
    });
    setNewInvInput("");
    setNewCoreFactInput("");
    setNewKnownFactInput("");
    setNewRelTarget("");
    setNewRelDesc("");
    setMsg(null);
  };

  const handleCreateCharacter = () => {
    const newChar: CharacterItem = {
      id: `char_${Date.now().toString(36)}`,
      name: "新角色",
      gender: "unknown",
      aliases: [],
      role: "supporting",
      status: "alive",
      activityState: "active",
      faction: "",
      location: "待定地点",
      personalityCore: "待补充性格核心",
      speechStyle: "自然克制",
      voiceSamples: ["“先把眼前的事办妥。”"],
      currentGoal: "待补充当前目标",
      inventory: [],
      archivedItems: [],
      coreFacts: [],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 0,
    };
    setEditingId(newChar.id);
    setDraft(newChar);
    setMsg(null);
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      setMsg("角色姓名不能为空");
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const normalized: CharacterItem = {
        ...draft,
        name: draft.name.trim(),
        location: draft.location.trim() || "未知地点",
        personalityCore: draft.personalityCore.trim() || "未填写",
        speechStyle: draft.speechStyle.trim() || "自然口语",
        currentGoal: draft.currentGoal.trim() || "未填写",
        voiceSamples:
          draft.voiceSamples.filter((s) => s.trim()).length > 0
            ? draft.voiceSamples.filter((s) => s.trim()).slice(0, 3)
            : ["“嗯。”"],
        faction: draft.faction?.trim() || undefined,
      };
      const exists = characters.some((c) => c.id === normalized.id);
      const nextList = exists
        ? characters.map((c) => (c.id === normalized.id ? normalized : c))
        : [...characters, normalized];
      await api.saveCharacters(slug, nextList);
      onSaved(nextList);
      setEditingId(null);
      setDraft(null);
      setMsg(`已保存角色「${normalized.name}」的档案与物品状态。`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCharacter = async (char: CharacterItem) => {
    const confirmed = await confirmDialog({
      title: `删除角色「${char.name}」？`,
      message: "删除后将从人物档案列表中移除该角色及其当前物品清单记录。",
      confirmLabel: "确认删除",
      cancelLabel: "取消",
      tone: "danger",
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const nextList = characters.filter((c) => c.id !== char.id);
      await api.saveCharacters(slug, nextList);
      onSaved(nextList);
      if (editingId === char.id) {
        setEditingId(null);
        setDraft(null);
      }
      setMsg(`已删除角色「${char.name}」。`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: `全部 (${characters.length})` },
              {
                id: "active",
                label: `活跃 (${characters.filter((c) => (c.activityState ?? (c.status === "dead" ? "retired" : "active")) === "active").length})`,
              },
              {
                id: "dormant",
                label: `暂离休眠 (${characters.filter((c) => c.activityState === "dormant").length})`,
              },
              {
                id: "retired",
                label: `已退场 (${characters.filter((c) => c.activityState === "retired" || c.status === "dead").length})`,
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCharFilter(opt.id)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                charFilter === opt.id
                  ? "bg-stone-900 text-white"
                  : "bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜姓名、势力、地点或物品..."
              className="w-48 rounded-xl border border-stone-200 bg-white py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={handleCreateCharacter}
            className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
          >
            <Plus className="h-3.5 w-3.5" />
            新增人物
          </button>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
          {msg}
        </div>
      )}

      {/* Inline Editor Drawer/Card when editing or creating */}
      {draft && editingId && (
        <div className="space-y-4 rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                编辑人物档案：{draft.name || "未命名"}
              </h3>
              <p className="font-mono text-[11px] text-stone-400">{draft.id}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveDraft()}
                className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "保存中…" : "保存人物档案"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setDraft(null);
                }}
                className="rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="block">
              <span className="font-medium text-stone-600">姓名</span>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">角色定位</span>
              <select
                value={draft.role}
                onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              >
                <option value="protagonist">主角 (protagonist)</option>
                <option value="major">核心角色 (major)</option>
                <option value="supporting">配角 (supporting)</option>
                <option value="antagonist">反派 (antagonist)</option>
                <option value="minor">次要角色 (minor)</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">性别 / 生存状态</span>
              <div className="mt-1 flex gap-1.5">
                <select
                  value={draft.gender ?? "unknown"}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      gender: e.target.value as CharacterItem["gender"],
                    })
                  }
                  className="w-20 rounded-lg border border-stone-300 bg-white px-2 py-1.5"
                >
                  <option value="male">男</option>
                  <option value="female">女</option>
                  <option value="unknown">未知</option>
                </select>
                <select
                  value={draft.status}
                  onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5"
                >
                  <option value="alive">存活</option>
                  <option value="injured">受伤</option>
                  <option value="missing">失踪</option>
                  <option value="captured">被俘</option>
                  <option value="dead">已故</option>
                </select>
              </div>
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">活跃度</span>
              <select
                value={draft.activityState ?? "active"}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    activityState: e.target.value as CharacterItem["activityState"],
                  })
                }
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              >
                <option value="active">活跃</option>
                <option value="dormant">暂离休眠</option>
                <option value="retired">已退场</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <label className="block">
              <span className="font-medium text-stone-600">所属势力 / 阵营</span>
              <input
                value={draft.faction ?? ""}
                onChange={(e) => setDraft({ ...draft, faction: e.target.value })}
                placeholder="例如：海港调查署 / 翡翠航运"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">当前位置</span>
              <input
                value={draft.location}
                onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">当前目标</span>
              <input
                value={draft.currentGoal}
                onChange={(e) => setDraft({ ...draft, currentGoal: e.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <label className="block">
              <span className="font-medium text-stone-600">性格核心</span>
              <textarea
                rows={2}
                value={draft.personalityCore}
                onChange={(e) => setDraft({ ...draft, personalityCore: e.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">此刻心里（怕什么、误会了什么、瞒着什么）</span>
              <textarea
                rows={2}
                value={draft.inner ?? ""}
                onChange={(e) => setDraft({ ...draft, inner: e.target.value || undefined })}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-stone-600">说话声线</span>
              <textarea
                rows={2}
                value={draft.speechStyle}
                onChange={(e) => setDraft({ ...draft, speechStyle: e.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5"
              />
            </label>
          </div>

          {/* Inventory Editor */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 text-xs">
            <span className="font-semibold text-stone-800">
              活跃随身物品（{draft.inventory.length}）
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {draft.inventory.map((item, idx) => (
                <span
                  key={`${item}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs text-stone-800 ring-1 ring-stone-200"
                >
                  {item}
                  <button
                    type="button"
                    title="移除该随身物品"
                    aria-label="移除该随身物品"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        inventory: draft.inventory.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-stone-400 hover:text-rose-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {draft.inventory.length === 0 && (
                <span className="text-stone-400">暂无随身物品</span>
              )}
            </div>
            <div className="mt-2 flex gap-1.5">
              <input
                value={newInvInput}
                onChange={(e) => setNewInvInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const items = splitLinesOrTokens(newInvInput);
                    if (items.length > 0) {
                      setDraft({
                        ...draft,
                        inventory: Array.from(new Set([...draft.inventory, ...items])),
                      });
                      setNewInvInput("");
                    }
                  }
                }}
                placeholder="输入物品名按回车或点添加（支持顿号/逗号分隔批量添加）"
                className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1"
              />
              <button
                type="button"
                onClick={() => {
                  const items = splitLinesOrTokens(newInvInput);
                  if (items.length > 0) {
                    setDraft({
                      ...draft,
                      inventory: Array.from(new Set([...draft.inventory, ...items])),
                    });
                    setNewInvInput("");
                  }
                }}
                className="rounded-lg bg-stone-800 px-3 py-1 font-medium text-white"
              >
                添加物品
              </button>
            </div>
          </div>

          {/* Core Facts & Known Facts */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3">
              <span className="font-semibold text-amber-950">
                永久核心事实（{draft.coreFacts?.length ?? 0}）
              </span>
              <div className="mt-1.5 space-y-1">
                {(draft.coreFacts ?? []).map((f, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-2 rounded bg-white px-2 py-1 ring-1 ring-amber-200/70"
                  >
                    <span>{f}</span>
                    <button
                      type="button"
                      title="删除该核心恒定事实"
                      aria-label="删除该核心恒定事实"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          coreFacts: (draft.coreFacts ?? []).filter((_, i) => i !== idx),
                        })
                      }
                      className="text-stone-400 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input
                  value={newCoreFactInput}
                  onChange={(e) => setNewCoreFactInput(e.target.value)}
                  placeholder="新增恒定身世/铁律..."
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newCoreFactInput.trim()) return;
                    setDraft({
                      ...draft,
                      coreFacts: [...(draft.coreFacts ?? []), newCoreFactInput.trim()],
                    });
                    setNewCoreFactInput("");
                  }}
                  className="rounded-lg bg-amber-700 px-2.5 py-1 font-medium text-white"
                >
                  添加
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3">
              <span className="font-semibold text-stone-800">
                角色已知情报 / 认知边界（{draft.knownFacts.length}）
              </span>
              <div className="mt-1.5 max-h-32 space-y-1 overflow-y-auto">
                {draft.knownFacts.map((f, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-2 rounded bg-white px-2 py-1 ring-1 ring-stone-200"
                  >
                    <span>{f}</span>
                    <button
                      type="button"
                      title="删除该已知事实"
                      aria-label="删除该已知事实"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          knownFacts: draft.knownFacts.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-stone-400 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input
                  value={newKnownFactInput}
                  onChange={(e) => setNewKnownFactInput(e.target.value)}
                  placeholder="新增角色已知信息..."
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newKnownFactInput.trim()) return;
                    setDraft({
                      ...draft,
                      knownFacts: [...draft.knownFacts, newKnownFactInput.trim()],
                    });
                    setNewKnownFactInput("");
                  }}
                  className="rounded-lg bg-stone-800 px-2.5 py-1 font-medium text-white"
                >
                  添加
                </button>
              </div>
            </div>
          </div>

          {/* Relationships */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-xs">
            <span className="font-semibold text-stone-800">人际关系</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {Object.entries(draft.relationships).map(([target, desc]) => (
                <span
                  key={target}
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 ring-1 ring-stone-200"
                >
                  <strong>{target}</strong>：{desc}
                  <button
                    type="button"
                    title="删除该人物关系"
                    aria-label="删除该人物关系"
                    onClick={() => {
                      const nextRel = { ...draft.relationships };
                      delete nextRel[target];
                      setDraft({ ...draft, relationships: nextRel });
                    }}
                    className="text-stone-400 hover:text-rose-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <input
                value={newRelTarget}
                onChange={(e) => setNewRelTarget(e.target.value)}
                placeholder="对象姓名或ID"
                className="w-32 rounded-lg border border-stone-300 bg-white px-2 py-1"
              />
              <input
                value={newRelDesc}
                onChange={(e) => setNewRelDesc(e.target.value)}
                placeholder="关系描述，例如：暗中防备的旧同僚"
                className="min-w-[160px] flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newRelTarget.trim() || !newRelDesc.trim()) return;
                  setDraft({
                    ...draft,
                    relationships: {
                      ...draft.relationships,
                      [newRelTarget.trim()]: newRelDesc.trim(),
                    },
                  });
                  setNewRelTarget("");
                  setNewRelDesc("");
                }}
                className="rounded-lg bg-stone-800 px-2.5 py-1 font-medium text-white"
              >
                添加关系
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Character Cards Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {filtered.map((c) => {
          const act = c.activityState ?? (c.status === "dead" ? "retired" : "active");
          return (
            <div key={c.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-base font-bold text-stone-900">{c.name}</h3>
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
                      {c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未知"}
                    </span>
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                      {c.role}
                    </span>
                    {c.faction && (
                      <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-700">
                        {c.faction}
                      </span>
                    )}
                    {act !== "active" && (
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                        {act === "dormant" ? "休眠" : "已退场"}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                    {c.id} · 状态：{c.status} · 位置：{c.location}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(c)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                  >
                    <Edit3 className="h-3 w-3" />
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCharacter(c)}
                    title={`删除${c.name}`}
                    className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-3 space-y-2 text-xs leading-relaxed text-stone-700">
                <div>
                  <strong className="text-stone-900">性格核心：</strong>
                  {c.personalityCore}
                </div>
                <div>
                  <strong className="text-stone-900">说话声线：</strong>
                  {c.speechStyle}
                </div>
                {c.voiceSamples.length > 0 && (
                  <div className="rounded-lg bg-stone-50 p-2 text-stone-600">
                    {c.voiceSamples.map((s, i) => (
                      <div key={i}>「{s}」</div>
                    ))}
                  </div>
                )}
                <div>
                  <strong className="text-stone-900">当前目标：</strong>
                  {c.currentGoal}
                </div>
                {c.inner && (
                  <div>
                    <strong className="text-stone-900">此刻心里：</strong>
                    {c.inner}
                  </div>
                )}
                {c.growth && c.growth.length > 0 && (
                  <div>
                    <strong className="text-stone-900">经历的变化：</strong>
                    <ul className="mt-1 space-y-1">
                      {c.growth.slice(-4).map((g, i) => (
                        <li key={`${g.chapter}-${i}`}>
                          第 {g.chapter} 章，{g.cause}。{g.change}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.coreFacts && c.coreFacts.length > 0 && (
                  <div className="rounded-lg bg-amber-50/70 p-2 text-amber-950">
                    <strong className="text-amber-900">永久核心事实：</strong>
                    {c.coreFacts.join("；")}
                  </div>
                )}
                {c.inventory.length > 0 && (
                  <div>
                    <strong className="text-stone-900">
                      活跃随身物（{c.inventory.length}
                      {c.archivedItems && c.archivedItems.length > 0
                        ? `，已归档 ${c.archivedItems.length}`
                        : ""}
                      ）：
                    </strong>
                    {c.inventory.slice(-18).join("、")}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
