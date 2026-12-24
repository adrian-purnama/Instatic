# Form Alerts

Get an **email** or a **Telegram** message when someone fills in a form on your
website. It works for any table, so also for entries added in another way. You
write the message, and put columns of the table in it.

- [Tutorial](#tutorial): your first alert
- [Connect Telegram](#connect-telegram)
- [Writing a message](#writing-a-message), with examples
- [How it works](#how-it-works)
- [Questions and problems](#questions-and-problems)

## Tutorial

### 1. Install it

Open **Plugins**, upload `form-alerts.plugin.zip` and approve it. **Form Alerts**
is now in the menu. You do not need to publish your site.

For emails, your site needs a working connection under **Email**. For Telegram,
see [below](#connect-telegram).

### 2. Make an alert

1. Open **Form Alerts** and press **New alert**.
2. Choose the table your form fills, for example *Contact*. You may be asked for
   your password: this lets the plugin read that table and no other. **Add another table** puts
   more tables in the same alert.
3. Tick **Email**, **Telegram** or both.
4. For email, enter the address it goes to. Put a comma between several (five at
   most).
5. Write the message. Click a column, such as `{Name}`, to put it where your
   cursor is. The example beside it shows how it will look.
6. Press **Send a test**. It uses made-up values.
7. Press **Save**.

Now fill in your own form once to see a real one arrive.

**One alert or several?** Put tables in one alert when the message can be the same,
for example *Contact*, *Orders* and *Booking* all to your Telegram. Make a separate
alert when the text or the receiver differs. The same table can be in more than
one alert: one for you by Telegram, one for a colleague by email.

## Connect Telegram

It is free and takes two minutes. Open **Form Alerts → Settings**.

1. In Telegram, open **@BotFather** and send `/newbot`. Choose a name, then a
   username that ends in `bot`. BotFather answers with a **token**, such as
   `123456789:AAE…`.
2. Paste the token under **Bot token** and press **Save token**.
3. Open your new bot in Telegram and press **Start**. A bot may not write to you
   before you do this.
4. Press **Find my chat** and choose your name. Telegram shows a message that you
   are connected.

**To a group instead:** add the bot to the group, send `/start` in it, press
**Find my chat** and choose the group.

All alerts go to the one chat you choose. Keep the token to yourself: whoever has
it can use your bot.

## Writing a message

Anything between `{` and `}` is filled in for each entry.

| Write | Becomes |
|---|---|
| `{Name}`, `{Phone}`, … | What the entry has in the column with that name |
| `{all fields}` | Every column that is filled in, one per line |
| `{table name}` | The name of the table |
| `{time added}` | When it came in, such as 24 Dec 2026, 14:05 |
| `{admin link}` | The address of the entry in your admin (for Telegram) |

A column that is empty leaves nothing behind. A name that is not a column cannot
be saved, so a typo is found right away.

**With several tables**, you can use the columns of all of them. What a table does
not have stays empty in its messages. `{table name}` and `{all fields}` fit every
table, so they are the easiest choice. Pick a table under **Show the example for**
to see its message.

### Examples

A contact form, short:

```
{Name} asks: {Message}
Call back: {Phone}
```

An order, for Telegram in a kitchen group:

```
🍜 New order from {Name}
{Order}
Pick up: {Time}

{admin link}
```

In Indonesian, for a clinic:

```
Janji baru: {Nama}
Tanggal: {Tanggal}
WhatsApp: {No HP}
Keluhan: {Keluhan}
```

Everything, without choosing:

```
{all fields}
```

### What is different in an email

- An email always ends with a link that opens the entry in your admin.
- **Addresses are spelled out**: `budi@mail.com` becomes
  `budi (at) mail (dot) com`, and `24/12/2026` becomes `24 / 12 / 2026`. Instatic
  does not let a plugin put anything clickable that a visitor typed into an
  email. Telegram shows everything as it was typed.
- Empty lines are left out, and after 28 lines the rest is put on the last one.
- The words of the link can be changed under **Email → Templates**. Your own text
  belongs in Form Alerts.

## How it works

1. A form is saved, or something else adds an entry to the table.
2. The plugin notes which entry it was. The visitor does not wait for it.
3. It reads the entry, fills in your text and sends it, within seconds.
4. If that fails, it tries again, for a day at most. The alert in the list says
   what is wrong until one gets through.

**An entry you add in the admin** is told a few minutes later, because a new row
starts empty. As long as it is empty, nothing is sent.

**Many at once.** At most 20 emails an hour go to one address. What is left is
told in one email per table: "12 new entries in Contact".

**What is kept.** Only which entry still has to be sent, never what is in it. The
bot token is stored encrypted. What you send to Telegram is stored by Telegram, so
leave out what should not be there.

## Questions and problems

| | |
|---|---|
| No email arrives | Send a test. If that fails, look at **Email**. If it works, look in the spam folder |
| "Email is not set up" | Add a connection and a sender under **Email** |
| "The site has no public address yet" | Set the site's address: the email needs it for its link |
| Find my chat shows nobody | Send your bot a new message, then press it again. Telegram forgets after a day |
| "Already used by another program" | The bot belongs to another program too. Make a new bot, or type the chat ID |
| "The bot may not write to this chat" | Open the bot and press Start, or add it to the group again |
| I renamed a column | Nothing breaks: the old name in your text still works |
| I renamed the table | The alert follows it. If not, edit the alert and choose the table again |
| No alert for changes | Right: only for new entries |

Good to know:

- Files a visitor uploads are not sent. Open the entry to see them.
- Removing the plugin deletes its alerts and the bot token, not your entries.

## For developers

Needs an Instatic with owner-granted tables (`@owner-granted`, migration `054`).
`shared/message.ts` turns a text into a message, for the screen's example and for
sending. `server/outbox.ts` holds what still has to be sent; the job
`send-waiting` looks at it every 5 minutes. Tests:
`bun test src/__tests__/plugins/formAlertsPlugin.test.ts`.

Build: `bun run instatic-plugin build examples/plugins/form-alerts` (needs the
`zip` command), which writes `form-alerts.plugin.zip`.
