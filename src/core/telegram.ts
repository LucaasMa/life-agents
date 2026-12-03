import { Bot, InlineKeyboard } from "grammy";
import type {
  ConfirmationCallback,
  IncomingMessage,
  MessageChannel,
} from "./ports.js";

export interface TelegramBotHandlers {
  onMessage(msg: IncomingMessage): Promise<void>;
  onConfirmation(cb: ConfirmationCallback): Promise<void>;
}

export function createTelegramAdapter(botToken: string) {
  const bot = new Bot(botToken);

  const channel: MessageChannel = {
    async sendText(userId, text) {
      const sent = await bot.api.sendMessage(Number(userId), text);
      return String(sent.message_id);
    },

    async sendConfirmation(userId, text, confirmationId) {
      const keyboard = new InlineKeyboard()
        .text("✅ Confirmar", `confirm:${confirmationId}`)
        .text("❌ Cancelar", `cancel:${confirmationId}`);

      const sent = await bot.api.sendMessage(Number(userId), text, {
        reply_markup: keyboard,
      });
      return String(sent.message_id);
    },

    async editMessage(userId, messageId, text) {
      await bot.api.editMessageText(Number(userId), Number(messageId), text);
    },
  };

  function bindHandlers(handlers: TelegramBotHandlers) {
    bot.on("message:text", async (ctx) => {
      await handlers.onMessage({
        userId: String(ctx.from.id),
        text: ctx.message.text,
      });
    });

    bot.on("message:voice", async (ctx) => {
      const file = await ctx.getFile();
      if (!file.file_path) return;
      const url = `https://api.telegram.org/file/bot${botToken}/${file.file_path}`;
      const res = await fetch(url);
      const arrayBuffer = await res.arrayBuffer();

      await handlers.onMessage({
        userId: String(ctx.from.id),
        audio: {
          mimeType: ctx.message.voice.mime_type ?? "audio/ogg",
          data: new Uint8Array(arrayBuffer),
        },
      });
    });

    bot.on("callback_query:data", async (ctx) => {
      const data = ctx.callbackQuery.data;
      const [action, confirmationId] = data.split(":");
      if (
        (action === "confirm" || action === "cancel") &&
        confirmationId
      ) {
        await ctx.answerCallbackQuery();
        await handlers.onConfirmation({
          userId: String(ctx.from.id),
          confirmationId,
          decision: action,
          messageId: ctx.callbackQuery.message
            ? String(ctx.callbackQuery.message.message_id)
            : undefined,
        });
      }
    });
  }

  return {
    channel,
    bindHandlers,
    start: () => bot.start(),
    stop: () => bot.stop(),
  };
}
