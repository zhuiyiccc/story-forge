import { describe, expect, it } from "vitest";
import {
  IDE_SLASH_COMMANDS,
  filterSlashCommands,
  parseSlashCommand,
} from "../src/utils/slashCommands";

describe("IDE slashCommands parser & matcher", () => {
  it("parses commands with and without arguments", () => {
    const check = parseSlashCommand("/check");
    expect(check?.command.name).toBe("check");
    expect(check?.arg).toBe("");

    const cont = parseSlashCommand("  /CONTINUE   让陈砚亮出提单副本  ");
    expect(cont?.command.name).toBe("continue");
    expect(cont?.arg).toBe("让陈砚亮出提单副本");

    const revise = parseSlashCommand("/revise 压缩开篇景物描写，加快对白节奏");
    expect(revise?.command.name).toBe("revise");
    expect(revise?.arg).toBe("压缩开篇景物描写，加快对白节奏");
  });

  it("ignores normal prose and unknown slash commands", () => {
    expect(parseSlashCommand("帮我查一下第2章伏笔")).toBeNull();
    expect(parseSlashCommand("/unknown_cmd hello")).toBeNull();
    expect(parseSlashCommand("正文里包含 /check 不是开头命令")).toBeNull();
  });

  it("filters slash commands by English name or Chinese description", () => {
    expect(filterSlashCommands("")).toHaveLength(IDE_SLASH_COMMANDS.length);
    expect(filterSlashCommands("res").map((c) => c.name)).toContain("resync");
    expect(filterSlashCommands("细纲").map((c) => c.name)).toContain("outline");
    expect(filterSlashCommands("0-token").map((c) => c.name)).toContain("check");
    expect(filterSlashCommands("不存在的命令xyz")).toHaveLength(0);
    expect(filterSlashCommands("一致性").map((c) => c.name)).toEqual(
      expect.arrayContaining(["check"]),
    );
    expect(filterSlashCommands("档案").map((c) => c.name)).toEqual(
      expect.arrayContaining(["resync"]),
    );
  });
});
