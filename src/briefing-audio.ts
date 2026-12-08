import { randomUUID } from "node:crypto";
import { InputFile, type Api } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import type { Delivery } from "./answer.js";
import type { Database } from "./db.js";
import { event } from "./db.js";
import { errorFields, opsLog } from "./ops-log.js";
import type { SpeechAudio } from "./providers.js";
import { formatTelegram } from "./telegram-format.js";
import { inThread, topicMissing, topicUnusable } from "./telegram-topics.js";

/** The Listen button's callback: a host-made record id, never model text. */
export const listenCallback = /^brf:([0-9a-f-]{36})$/;
const type = "telegram.briefing_audio";
interface AudioRecord {
  text: string;
  title: string;
  fileId?: string;
  lease?: string;
  leaseUntil?: number;
}
type AudioApi = Pick<Api, "sendAudio">;
type Speaker = {
  readonly synthesisReady: boolean;
  speak(text: string, kind: "audio"): Promise<SpeechAudio>;
};

/** The words a briefing says aloud: its reply, then its other sections, as plain text. */
export function spokenBriefing(delivery: Delivery) {
  const sections = (delivery.sections ?? [])
    .slice(1)
    .map((s) => `${s.title}\n${s.body}`);
  return [delivery.reply, ...sections]
    .map((text) =>
      formatTelegram(text)
        .map((part) => part.text)
        .join(""),
    )
    .join("\n\n")
    .replace(/^Open Sections for .*$/m, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * "🎧 Listen" under a daily briefing. The briefing text is stored when the briefing is
 * sent; a tap turns that stored text into speech (no model call) and sends it as an audio
 * file in the briefing's thread. Telegram's file_id is kept, so later taps resend the same
 * file without speaking again. Shown only when text-to-speech is configured.
 */
export class BriefingAudio {
  constructor(
    private db: Database,
    private voice: Speaker,
    private api: AudioApi,
    private now: () => number = Date.now,
  ) {}
  get enabled() {
    return this.voice.synthesisReady;
  }
  /** Stores the briefing's words and returns the button row, or nothing without TTS. */
  async button(
    user: string,
    delivery: Delivery,
  ): Promise<InlineKeyboardButton[][] | undefined> {
    if (!this.enabled) return undefined;
    const text = spokenBriefing(delivery);
    if (!text) return undefined;
    const id = randomUUID();
    const date = new Date(this.now()).toLocaleDateString("en-SG", {
      timeZone: "Asia/Singapore",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    await event(this.db, user, id, type, {
      text,
      title: `Briefing, ${date}`,
    } satisfies AudioRecord);
    return [[{ text: "🎧 Listen", callback_data: `brf:${id}` }]];
  }
  /**
   * Sends the briefing's audio. Two taps cannot both speak it: the record is leased first.
   * Returns a short notice for the owner when nothing was sent.
   */
  async listen(user: string, id: string, thread?: number) {
    const lease = randomUUID();
    const claimed = (
      await this.db.query(
        `UPDATE events SET data=data || jsonb_build_object('lease',$3::text,'leaseUntil',$4::bigint)
         WHERE run_id=$1 AND user_id=$2 AND type=$5 AND COALESCE((data->>'leaseUntil')::bigint,0)<$6 RETURNING data`,
        [id, user, lease, this.now() + 120_000, type, this.now()],
      )
    ).rows[0]?.data as AudioRecord | undefined;
    if (!claimed) {
      const exists = (
        await this.db.query(
          "SELECT 1 FROM events WHERE run_id=$1 AND user_id=$2 AND type=$3",
          [id, user, type],
        )
      ).rows.length;
      return exists
        ? "The audio is already on its way."
        : "That briefing's audio is no longer available.";
    }
    try {
      const options = {
        ...inThread(thread),
        title: claimed.title,
        performer: "Chief",
        caption: "AI-generated voice",
      };
      if (claimed.fileId) {
        try {
          await this.api.sendAudio(user, claimed.fileId, options);
          return undefined;
        } catch (error) {
          // Anything but a 400 may have arrived.
          if ((error as { error_code?: number }).error_code !== 400)
            return uncertain(error);
          // A 400 sent nothing. Only a refused file_id is worth speaking again: a refused
          // topic would refuse the fresh audio too.
          if (topicMissing(error) || topicUnusable(error)) {
            opsLog("briefing.audio_topic_refused", "warn", errorFields(error));
            return "Telegram refused the audio just now. Tap Listen to try again.";
          }
        }
      }
      let audio: SpeechAudio;
      try {
        audio = await this.voice.speak(claimed.text, "audio");
      } catch (error) {
        opsLog("briefing.audio_failed", "warn", errorFields(error));
        return "I couldn't make the audio just now. The briefing text is above; tap Listen to try again.";
      }
      let sent;
      try {
        sent = await this.api.sendAudio(
          user,
          new InputFile(audio.bytes, "briefing.mp3"),
          options,
        );
      } catch (error) {
        return (error as { error_code?: number }).error_code === 429 ||
          (error as { error_code?: number }).error_code === 400
          ? "Telegram refused the audio just now. Tap Listen to try again."
          : uncertain(error);
      }
      const fileId = sent.audio?.file_id;
      if (fileId)
        await this.db.query(
          "UPDATE events SET data=data || jsonb_build_object('fileId',$3::text) WHERE run_id=$1 AND user_id=$2 AND type=$4",
          [id, user, fileId, type],
        );
      return undefined;
    } finally {
      await this.db.query(
        "UPDATE events SET data=data - 'lease' - 'leaseUntil' WHERE run_id=$1 AND user_id=$2 AND type=$3 AND data->>'lease'=$4",
        [id, user, type, lease],
      );
    }
  }
}
const uncertain = (error: unknown) => {
  opsLog("briefing.audio_send_uncertain", "warn", errorFields(error));
  return "I couldn't confirm the audio was sent. Check above before tapping Listen again.";
};
