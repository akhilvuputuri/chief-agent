import type { Api } from "grammy";
import type { BotCommand } from "grammy/types";
import { asideCommand } from "./aside.js";
import { errorFields, opsLog } from "./ops-log.js";

/**
 * The owner's command menu: every slash command the message handler in telegram.ts
 * accepts, except the few in `unlistedCommands`. tests/telegram-commands.test.ts checks
 * this list against the handler, so a new command must be added here too.
 */
export const ownerCommands: readonly BotCommand[] = [
  { command: "status", description: "Unfinished tracked tasks" },
  { command: "continue", description: "More budget for paused work" },
  { command: "cancel", description: "Cancel tracked work" },
  asideCommand,
  { command: "briefing", description: "Today's tasks and notes" },
  { command: "items", description: "Saved tasks and notes" },
  { command: "schedules", description: "Reminders and briefings" },
  { command: "drafts", description: "Calendar drafts to approve" },
  { command: "roles", description: "Saved job roles" },
  { command: "library", description: "Library shelf and card link" },
  { command: "portfolio", description: "IBKR holdings" },
  { command: "google", description: "Google connections" },
  { command: "invoices", description: "Invoice collections" },
  { command: "canvases", description: "Saved canvases" },
  { command: "app", description: "Open the Chief mini app" },
  { command: "statusline", description: "Pinned status line on or off" },
  { command: "voice", description: "Voice notes and audio replies" },
  { command: "start", description: "What Chief can do" },
  { command: "reset", description: "Start a fresh conversation" },
];

/** Accepted commands kept out of the menu, and why. */
export const unlistedCommands: Readonly<Record<string, string>> = {
  approve: "needs the approval id from a card; a bare tap would do nothing",
  deny: "needs the approval id from a card; a bare tap would do nothing",
  workcancel: "the same as /cancel",
};

const same = (a: readonly BotCommand[], b: readonly BotCommand[]) =>
  a.length === b.length &&
  a.every(
    (c, i) =>
      c.command === b[i]!.command && c.description === b[i]!.description,
  );

type CommandApi = Pick<Api, "getMyCommands" | "setMyCommands">;
/**
 * Shows the menu in each owner's private chat only (BotCommandScopeChat) and keeps the
 * default scope empty, so anyone else who opens the bot sees no commands. Each scope is
 * written only when Telegram's copy differs. A failure is logged; the commands still work
 * when typed.
 */
export async function syncCommands(
  api: CommandApi & Partial<Pick<Api, "deleteMyCommands">>,
  owners: readonly string[],
) {
  try {
    const shared = await api.getMyCommands();
    if (shared.length && api.deleteMyCommands) await api.deleteMyCommands();
    for (const owner of owners) {
      const scope = { type: "chat", chat_id: Number(owner) } as const;
      if (!same(await api.getMyCommands({ scope }), ownerCommands))
        await api.setMyCommands(ownerCommands, { scope });
    }
  } catch (error) {
    opsLog("telegram.commands_failed", "warn", errorFields(error));
  }
}
