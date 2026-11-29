/**
 * The whole Haven integration for this app, in one place.
 *
 * A Haven app is an ordinary web page that talks to its host over a postMessage
 * bridge. There are only four moves, and they are all here:
 *
 * 1. `createMindooDBAppBridge()` then `await bridge.connect()` — the handshake.
 * 2. `await session.getLaunchContext()` — who the user is, which databases this app
 *    was granted, what theme the host is in.
 * 3. `await session.openDatabase(id)` — the `documents` / `attachments` API for one
 *    granted database.
 * 4. `session.onThemeChange(...)` — the host pushes light/dark changes; returns an
 *    unsubscribe function.
 *
 * Optional, but every app should have it: `session.agent.registerTools(...)` offers
 * the app's tools to AI agents (see `agentTools.ts`). Hosts without agent support
 * have no `session.agent`.
 *
 * What this app may do with a database is decided by Haven, not by this code. The
 * granted capabilities arrive on `launchContext.databases[].capabilities`, and the UI
 * should read them rather than assume (see `canWrite` below). Asking for more than
 * `haven-app.json` declares does not fail silently — it fails.
 */
import { computed, onBeforeUnmount, ref } from "vue";
import {
  createMindooDBAppBridge,
  type MindooDBAppDatabase,
  type MindooDBAppHostTheme,
  type MindooDBAppLaunchContext,
  type MindooDBAppSession,
} from "mindoodb-app-sdk";

import appDefinition from "../public/haven-app.json";

import { createAgentTools } from "@/agentTools";

/**
 * The logical database id declared in `haven-app.json`. The generated-app builder
 * rewrites that file (typically to `app_<slug>`), so this constant follows it instead
 * of hardcoding `main`.
 */
export const MAIN_DATABASE_ID =
  appDefinition.defaultLaunchDatabaseId ??
  appDefinition.databases?.[0]?.logicalDatabaseId ??
  "main";

function readErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useHavenApp() {
  const session = ref<MindooDBAppSession | null>(null);
  const launchContext = ref<MindooDBAppLaunchContext | null>(null);
  const database = ref<MindooDBAppDatabase | null>(null);
  const theme = ref<MindooDBAppHostTheme>({ mode: "light", preset: "mindoo" });
  const connecting = ref(false);
  const error = ref<string | null>(null);

  let unsubscribeTheme: (() => void) | null = null;
  let unsubscribeLocale: (() => void) | null = null;

  const connected = computed(() => session.value !== null);
  const userName = computed(() => launchContext.value?.user.username ?? "");
  const databaseInfos = computed(() => launchContext.value?.databases ?? []);
  const mainDatabaseInfo = computed(
    () => databaseInfos.value.find((info) => info.id === MAIN_DATABASE_ID) ?? null,
  );
  /** Haven grants capabilities per database; never assume, always check. */
  const canWrite = computed(
    () => mainDatabaseInfo.value?.capabilities.includes("create") === true,
  );

  /** What agents see in `get_context` and Haven's `haven_get_context`. Small and semantic. */
  const agentContext = computed(() => ({
    user: userName.value,
    databases: databaseInfos.value.map((info) => ({
      databaseId: info.id,
      title: info.title,
      capabilities: info.capabilities,
    })),
    canWrite: canWrite.value,
  }));

  const agentTools = createAgentTools({
    database: () => database.value,
    context: () => agentContext.value,
  });

  /** Screen readers pick their voice from `lang`; follow Haven's UI language. */
  function applyLocale(locale: string) {
    if (locale) {
      document.documentElement.lang = locale;
    }
  }

  /** Mirror the host theme onto the document so CSS can follow it. */
  function applyTheme(next: MindooDBAppHostTheme) {
    theme.value = next;
    document.documentElement.dataset.theme = next.mode;
  }

  async function connect() {
    connecting.value = true;
    error.value = null;
    try {
      const bridge = createMindooDBAppBridge();
      const nextSession = await bridge.connect();
      session.value = nextSession;

      const context = await nextSession.getLaunchContext();
      launchContext.value = context;
      applyTheme(context.theme);
      unsubscribeTheme = nextSession.onThemeChange(applyTheme);
      applyLocale(context.locale);
      unsubscribeLocale = nextSession.onLocaleChange(applyLocale);

      // Opening a database is optional for a welcome screen, but doing it here proves
      // the mapping in haven-app.json actually resolved.
      if (mainDatabaseInfo.value) {
        database.value = await nextSession.openDatabase(MAIN_DATABASE_ID);
      }

      // Haven answers `enabled: false` while the user has agent access off for this app;
      // the tools are kept and offered as soon as it is switched on. A failure here must
      // not break the app, so it is only logged.
      if (nextSession.agent) {
        nextSession.agent
          .registerTools(agentTools)
          .then(() => nextSession.agent?.setContext(agentContext.value))
          .catch((agentError: unknown) => console.warn("Could not offer agent tools.", agentError));
      }
    } catch (connectError) {
      error.value = readErrorMessage(
        connectError,
        "Could not reach the Haven host. Open this app from Haven rather than directly in a browser tab.",
      );
    } finally {
      connecting.value = false;
    }
  }

  async function disconnect() {
    unsubscribeTheme?.();
    unsubscribeTheme = null;
    unsubscribeLocale?.();
    unsubscribeLocale = null;
    const current = session.value;
    session.value = null;
    database.value = null;
    if (!current) {
      return;
    }
    try {
      await current.disconnect();
    } catch {
      // Teardown is best-effort; the host drops the port either way.
    }
  }

  onBeforeUnmount(() => {
    void disconnect();
  });

  return {
    canWrite,
    connect,
    connected,
    connecting,
    database,
    databaseInfos,
    disconnect,
    error,
    launchContext,
    mainDatabaseInfo,
    theme,
    userName,
  };
}
