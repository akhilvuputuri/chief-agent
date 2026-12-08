# 236 — Can Chief be tested through Telegram without the owner?

Work date(s): 2026-12-08. Written/revised: 2026-12-08.
Status: implemented and tested, not yet released. Reference: [the replay suite's README](../../evals/replay/README.md), [journal 233](233-a-replay-suite.md).

## User-visible problem and preceding iteration

Everything Chief gained since 2 December waits for the owner to try it in Telegram. The replay suite ([journal 233](233-a-replay-suite.md)) runs whole requests, but it hands the owner's message straight to the assistant. Chief's Telegram code is not in it: receiving a message, the allow-list, topics, files, approval cards and their buttons, and sending the reply.

- **The owner asked on 8 December** for a way to test these without testing by hand, and named driving their own Telegram app as the last resort.
- **The existing Telegram tests** feed one update at a time to the bot object in the test process and replace its outgoing calls. They do not fetch updates, send over HTTP or run a real turn behind the bot.

## Evidence

- **Measured (code at `4fe16a45`):** the bot was built as `new Bot(token)` in `src/telegram.ts`, so its Bot API address was grammY's default, and the address a file is downloaded from was written out in full in the same file. Neither could point anywhere else.
- **Checked on the original pages, 8 December:**
  - grammY's client takes `apiRoot`, the Bot API server's address, and `environment`, which selects Telegram's test servers ([ApiClientOptions](https://grammy.dev/ref/core/apiclientoptions)).
  - Telegram runs a separate test environment with its own accounts and bots ([Bot features, "Testing your bot"](https://core.telegram.org/bots/features#testing-your-bot)).
  - A bot can now message another bot in a private chat when both have Bot-to-Bot Communication Mode on ([Bot-to-bot communication](https://core.telegram.org/api/bots/bot-to-bot)).
- **Reported by research agents and not checked by me:** Hermes Agent tests against a stand-in for each platform; the common way to test a bot against real Telegram is a scripted user account with a separate test bot.
- **Owner decision, 8 December 2026:** offered the stand-in first or Telegram's test servers first, the owner answered "Yes, build it" to the stand-in.
- **Measured, 8 December 2026:** one full run of the replay suite through the stand-in on `anthropic/claude-opus-5.5` passed 6 of 6 for $0.69, from an uncommitted tree on `4fe16a45`.

## Diagnosis and alternatives

**A stand-in Bot API, and Chief's own Telegram code talking to it.** `evals/replay/fake-telegram.ts` is a small HTTP server with the Bot API methods Chief calls. The replay world starts Chief's real `telegram()` bot with its address set to that server and starts the real polling loop. A scripted owner then acts in a private chat with the bot:

- sends a message or a file, which Chief fetches with `getUpdates` as it does from Telegram;
- reads what the bot showed, with its topic and its buttons;
- taps a button, which arrives as a callback query.

**What this covers that nothing did before:**

- the polling loop fetching and confirming updates over HTTP;
- the allow-list, with a real turn behind it;
- topics: the four topics created at start-up, and each message's topic;
- a file download through `getFile` and the file address;
- an approval card delivered with its buttons, and the tap that confirms it;
- a routine's message arriving unasked.

**A method the stand-in lacks is a failure, not a pass.** It answers an unknown method with an error and lists it, and the tests and the runner check that the list is empty. So when Chief starts calling a new method, the self-test fails until the stand-in has it.

**What it cannot show.**

- **Anything only Telegram does:** its limits on rate and message length, rejected formatting, how a client renders a message, a dropped connection.
- **Voice notes.** They need a speech-to-text provider, which the world does not have.
- **The gateway's own sending code for background work.** `sendWorkMessage` in `src/main.ts` is not importable, so the world repeats its two steps (the topic, then the message) with the same classes. The cards that function sends after a background message (calendar, library, links, portfolio) are not exercised.
- **Cards other than a watch's.** The calendar, library and portfolio cards need services the world does not have.

Alternatives considered:

- **Telegram's test servers**, with a test user driven by a script and a test bot. This is the real thing and is the next step. It needs an API id and hash only the owner can create, and it is unproven whether a test account can be made by a script and whether buttons, files and topics all work there.
- **A second real account driven by a script.** Not chosen: it needs a phone number and risks the account.
- **A second bot messaging Chief's bot.** Not chosen: a bot cannot tap a button.
- **An existing fake Bot API package.** Not chosen: the one found (`telegram-test-api`) does not list editing messages, callback queries, files or topics, and the methods Chief calls are few enough to write.
- **Running the whole gateway process against the stand-in.** Not done: it needs a Postgres server and a stand-in for the model's API as well. It would close the gap around `src/main.ts`, and a staging gateway for the test servers would need the same.

## Implementation and review

- **`src/config.ts`**: `TELEGRAM_API_ROOT`, optional. Unset, nothing changes.
- **`src/telegram.ts`**: the bot is built with that address when it is set, and the file address uses it.
- **`evals/replay/fake-telegram.ts`**: the stand-in. `getMe`, `getUpdates`, `sendMessage`, `editMessageText`, `editMessageReplyMarkup`, `deleteMessage`, `answerCallbackQuery`, `sendChatAction`, `sendDocument`, `sendPhoto`, `sendVoice`, `sendAnimation`, `getFile` and the file address, `createForumTopic`, `editForumTopic`, `setMyCommands`, `deleteWebhook`.
- **`evals/replay/world.ts`**: `telegram`, `topics` and `watches` options. With `telegram`, `ask` sends the owner's message through the stand-in and returns what the bot showed.
- **`evals/replay/run.ts`**: `--telegram` runs the scenarios that way.
- **`tests/telegram-self-test.test.ts`**: four tests with a scripted model, in the ordinary checks.

**Production is not affected by the new setting.** `compose.yaml` passes the gateway a fixed list of variables and this one is not in it, so the production gateway cannot receive it without a Compose change.

No database, Compose or image-layout change. An ordinary release.

## Verification and outcome

- `tests/telegram-self-test.test.ts`, 4 pass:
  - a message is answered in the owner's chat, and someone not on the allow-list gets no reply and costs no model call;
  - with topics, the flight scenario passes with every message read from the chat, and each was sent in a topic;
  - a picture the owner sends is saved in the home's inbox;
  - a watch's card arrives with its two buttons, and tapping "Confirm monitoring" approves it and makes the watch active.
- The live run above. Read by hand for two scenarios: the chat showed Chief's note while it worked, its reply, and the routine's message, all in the Main topic.

**Not measured:** the same against real Telegram.

## Follow-up and next iteration

- **Telegram's test servers**, when the owner provides an API id and hash. grammY's `environment` option is the switch on Chief's side; a staging gateway with its own database is the rest.
- **Voice notes**, with a stand-in for the speech-to-text provider.
- **The background sending path in `src/main.ts`**, by moving `sendWorkMessage` where the world can call it, or by running the gateway as a process.
