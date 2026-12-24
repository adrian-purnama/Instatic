/** Telegram's Bot API, as far as alerts need it. The token is part of the address, so an address never gets into an error. */

/** Words for the owner. */
export class TelegramError extends Error {}

export const looksLikeToken = (token: string) => /^\d{5,20}:[\w-]{30,80}$/.test(token)

interface Answer { ok?: boolean; result?: unknown; description?: string; error_code?: number }

async function ask(token: string, method: string, body: Record<string, unknown> = {}): Promise<unknown> {
  let answer: Answer
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    answer = (await response.json()) as Answer
  } catch {
    throw new TelegramError('Telegram did not answer. It is tried again by itself.')
  }
  if (answer.ok) return answer.result
  const said = String(answer.description ?? '').slice(0, 200)
  switch (answer.error_code) {
    case 401: case 404: throw new TelegramError('Telegram does not know this bot token. Copy it again from @BotFather.')
    case 403: throw new TelegramError('The bot may not write to this chat. Open the bot in Telegram and press Start, or add it to the group again.')
    case 409: throw new TelegramError('This bot is already used by another program, so its chats cannot be listed. Type the chat ID yourself, or make a new bot.')
    case 429: throw new TelegramError('Too many messages at once for Telegram. The rest follow in a few minutes.')
    default: throw new TelegramError(/chat not found/i.test(said) ? 'Telegram cannot find this chat. Send the bot a message first, then find the chat again.' : `Telegram refused it: ${said || 'no reason given'}`)
  }
}

/** The bot's own name, which also shows that the token works. */
export async function botName(token: string): Promise<string> {
  const me = (await ask(token, 'getMe')) as { username?: string }
  return String(me.username ?? '')
}

export async function sendTelegram(token: string, chatId: string, text: string): Promise<void> {
  // No parse mode: what a visitor typed is shown as typed, and never read as markup.
  await ask(token, 'sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } })
}

interface Chat { id?: number; title?: string; first_name?: string; last_name?: string; username?: string }

/** The chats the bot heard from in the last day, newest first. */
export async function recentChats(token: string): Promise<{ id: string; name: string }[]> {
  const updates = (await ask(token, 'getUpdates', { limit: 100 })) as Record<string, { chat?: Chat } | undefined>[]
  const chats = new Map<string, { id: string; name: string }>()
  for (const update of [...updates].reverse()) {
    const chat = (update.message ?? update.channel_post ?? update.my_chat_member)?.chat
    if (chat?.id === undefined || chats.has(String(chat.id))) continue
    const name = chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id))
    chats.set(String(chat.id), { id: String(chat.id), name })
  }
  return [...chats.values()]
}
