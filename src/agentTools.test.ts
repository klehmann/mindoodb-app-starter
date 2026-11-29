/**
 * The agent tools, called directly: `execute(input)` against the SDK's mock database.
 * No bridge, no Vue. Add a test like these for every tool you write.
 */
import type { MindooDBAppAgentTool } from "mindoodb-app-sdk";
import { createMockMindooDBAppSession } from "mindoodb-app-sdk/testing";
import { describe, expect, it } from "vitest";

import { createAgentTools } from "@/agentTools";

async function setup() {
  const mock = createMockMindooDBAppSession({
    databases: [
      {
        info: { id: "main", title: "Main", capabilities: ["read", "create"] },
        documents: [
          { id: "d1", data: { title: "First" } },
          { id: "d2", data: { title: "Second" } },
        ],
      },
    ],
  });
  const database = await mock.session.openDatabase("main");
  let open = true;
  const tools = createAgentTools({
    database: () => (open ? database : null),
    context: () => ({ user: "ada", canWrite: true }),
  });
  const call = (name: string, input: Record<string, unknown> = {}) =>
    (tools.find((tool) => tool.name === name) as MindooDBAppAgentTool).execute(input);
  return { call, close: () => (open = false) };
}

describe("agent tools", () => {
  it("get_context returns what the app shows", async () => {
    const { call } = await setup();
    expect(await call("get_context")).toEqual({ user: "ada", canWrite: true });
  });

  it("documents_list lists documents and honours limit", async () => {
    const { call } = await setup();
    const all = (await call("documents_list")) as { total: number; documents: Array<{ docId: string; fields: unknown }> };
    expect(all.total).toBe(2);
    expect(all.documents.map((d) => d.docId).sort()).toEqual(["d1", "d2"]);

    const one = (await call("documents_list", { limit: 1 })) as { truncated?: boolean; documents: unknown[] };
    expect(one.documents).toHaveLength(1);
    expect(one.truncated).toBe(true);
  });

  it("says what is wrong instead of failing silently", async () => {
    const { call, close } = await setup();
    await expect(call("documents_list", { limit: -3 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    close();
    await expect(call("documents_list")).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("uses names Haven accepts", () => {
    const tools = createAgentTools({ database: () => null, context: () => ({}) });
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(tool.description.length).toBeGreaterThan(20);
    }
  });
});
