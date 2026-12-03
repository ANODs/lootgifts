// Bot API: webhook handling and one-time setup.

import { parseRef } from '@lootgifts/shared/rewards';
import { bank, type Env } from './env';
import { answerPreCheckout, creditStarsPayment, type PreCheckout, type SuccessfulPayment } from './topup';

export async function botCall<T = unknown>(env: Env, method: string, body: unknown): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!data.ok) throw new Error(`${method}: ${data.description ?? res.status}`);
  return data.result as T;
}

/** Best-effort message from the bot; never throws. */
export async function notify(env: Env, chatId: number | string, html: string, button?: string): Promise<void> {
  try {
    await botCall(env, 'sendMessage', {
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      ...(button
        ? { reply_markup: { inline_keyboard: [[{ text: button, web_app: { url: appUrl(env, 'profile') } }]] } }
        : {}),
    });
  } catch (e) {
    console.error('notify', chatId, e);
  }
}

function appUrl(env: Env, startParam?: string): string {
  const url = new URL(env.WEB_URL);
  if (startParam) url.searchParams.set('startapp', startParam);
  return url.toString();
}

interface Update {
  update_id: number;
  message?: {
    chat: { id: number; type: string };
    from?: { id: number; first_name: string; language_code?: string };
    text?: string;
    successful_payment?: SuccessfulPayment;
  };
  pre_checkout_query?: PreCheckout;
}

const WELCOME =
  '🎁 <b>Loot Gifts</b>\n\n' +
  'Смотри рекламу — получай билеты.\n' +
  'Трать билеты в играх и в маркете — забирай настоящие подарки Telegram.\n\n' +
  'Жми кнопку ниже 👇';

export async function handleUpdate(env: Env, update: Update): Promise<void> {
  if (update.pre_checkout_query) return answerPreCheckout(env, update.pre_checkout_query);
  const msg = update.message;
  if (msg?.successful_payment && msg.from) return creditStarsPayment(env, msg.from, msg.successful_payment);
  if (!msg?.text || msg.chat.type !== 'private') return;
  const [command, param] = msg.text.trim().split(/\s+/, 2);
  if (command === '/start' || command === '/app') {
    // Writing to the bot is what lets it message the user later.
    if (msg.from) await bank(env).setWriteOk(msg.from.id).catch(() => {});
    // Invited through the bot link: remember who, for when they first open the app.
    const inviter = parseRef(param);
    if (msg.from && inviter) await bank(env).rememberRef(msg.from.id, inviter).catch(() => {});
    await botCall(env, 'sendMessage', {
      chat_id: msg.chat.id,
      text: WELCOME,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '🎰 Играть', web_app: { url: appUrl(env, param) } }]],
      },
    });
  }
}

/** Points the bot at this Worker and sets the menu button to the mini app. */
export async function setupBot(env: Env, origin: string) {
  const webhook = `${origin}/bot/webhook`;
  await botCall(env, 'setWebhook', {
    url: webhook,
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ['message', 'pre_checkout_query'],
    drop_pending_updates: true,
  });
  await botCall(env, 'setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'Играть', web_app: { url: env.WEB_URL } },
  });
  await botCall(env, 'setMyCommands', {
    commands: [{ command: 'start', description: 'Открыть Loot Gifts' }],
  });
  const me = await botCall<{ username: string }>(env, 'getMe', {});
  return { webhook, bot: me.username, webApp: env.WEB_URL };
}
