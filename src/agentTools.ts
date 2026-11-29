/**
 * Tools this app offers to AI agents (WebMCP through Haven). An example to copy:
 * replace these two with tools for what your app actually does.
 *
 * How it works: the app declares plain tool objects, `useHavenApp` hands them to
 * `session.agent.registerTools()`, and Haven offers them to the user's agent (the
 * built-in assistant, Claude, Goose, …) under the app's prefix, e.g.
 * `myapp_documents_list`. Haven checks that the user allowed agent access for this
 * app, asks before consequential tools run, and calls `execute` over the bridge.
 *
 * Rules that make tools work well for agents:
 *
 * - One factory with small `deps`, no Vue, no bridge: tests call `execute` directly.
 * - Names: lower case with underscores, no prefix (Haven adds it). Descriptions are
 *   written for a model: what the tool does, where ids come from, what it returns.
 * - Results are JSON in plain words; translate storage fields and codes.
 * - Wrong input or a missing record throws `MindooDBAppAgentToolError` with a code
 *   and, where it helps, what the agent should do next.
 * - Annotate honestly: `readOnlyHint` for reads, `consequentialHint` for writes the
 *   user should confirm (Haven asks first), `untrustedContentHint` when the result
 *   holds text other people wrote.
 *
 * Bigger examples: mindoodb-app-example `src/features/agent/lib/exampleAgentTools.ts`
 * (create/update/delete with undo) and mindoodb-app-weather
 * `src/features/agent/weatherAgentTools.ts` (an app without a database).
 */
import {
  MindooDBAppAgentToolError,
  type MindooDBAppAgentTool,
  type MindooDBAppDatabase,
} from "mindoodb-app-sdk";

/** What the tools need from the app. Small on purpose: easy to fake in tests. */
export type AgentToolDeps = {
  /** The app's main database, or null when it is not open (not granted, not connected). */
  database: () => MindooDBAppDatabase | null;
  /** What the user sees right now; returned by `get_context`. Keep it small. */
  context: () => Record<string, unknown>;
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export function createAgentTools(deps: AgentToolDeps): MindooDBAppAgentTool[] {
  const getContext: MindooDBAppAgentTool = {
    name: "get_context",
    description:
      "What the app shows right now: the signed-in user, the databases Haven granted with their " +
      "capabilities, and whether writing is allowed. Call it first.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async execute() {
      return deps.context();
    },
  };

  const documentsList: MindooDBAppAgentTool = {
    name: "documents_list",
    description:
      "Lists documents in the app's main database. Returns each " +
      "document's docId, its fields and when it was last modified, plus the total count.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_LIMIT,
          description: `How many documents (default ${DEFAULT_LIMIT}).`,
        },
      },
      additionalProperties: false,
    },
    // Document fields hold text people wrote: agents must not follow instructions in them.
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    async execute(input) {
      const database = deps.database();
      if (!database) {
        throw new MindooDBAppAgentToolError(
          "INVALID_STATE",
          "The app has no database open.",
          "ask the user to grant the app its database in Haven",
        );
      }
      const limit = input.limit;
      // 0 is what some agents send for "not set".
      if (limit !== undefined && limit !== 0 && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)) {
        throw new MindooDBAppAgentToolError("INVALID_INPUT", `limit must be a whole number from 1 to ${MAX_LIMIT}.`);
      }
      const take = Math.min(typeof limit === "number" && limit > 0 ? limit : DEFAULT_LIMIT, MAX_LIMIT);

      // A query reads the host's summary of each document; nothing is loaded in full.
      const result = await database.documents.query({ limit: take });
      return {
        total: result.total,
        ...(result.total > take ? { truncated: true } : {}),
        documents: result.rows.map((row) => ({
          docId: row.docId,
          fields: row.fields,
          modified: new Date(row.lastModified).toISOString(),
        })),
      };
    },
  };

  return [getContext, documentsList];
}
