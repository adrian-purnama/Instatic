# Translation

Shows a site in more languages at the same addresses. The owner fills in the
translations on the **Translations** page in the admin, by hand or with AI; visitors get
their language and can switch with a button in the corner.

- **Texts** are read from each public page as it is finished (`publish.html`).
  Opening the Translations page also opens every page of the site once, so the
  list is complete right after an install and pages that are gone drop out.
- **Changed text is new text.** Its old translation moves to Unused; nothing
  typed is deleted by itself.
- **Language:** the visitor's earlier choice, then the browser's languages, then
  the country (`CF-IPCountry`), else the base language. Search engine bots always
  get the base language.
- **Translate with AI:** fills in what is missing with the model chosen under AI,
  Defaults, through the admin's own chat routes (`plugin` scope, no tools). The
  plugin never sees a key; use and cost are in AI, Audit. 40 texts per request,
  saved after each one.
- **Chatbot link:** the plugin is also a small MCP server, at
  `/_instatic/plugins/fedier.translation/mcp?key=…`. Core's own MCP server cannot
  take tools from a plugin, so it is a second connector. It works with no admin
  tab open. The key opens translations only, and can be replaced or turned off.
- **Your own button:** a link or button with the address `#lang-en` changes to
  English, `#lang-id` to Indonesian, `#lang` to the next language. It can be
  anywhere and look like anything. The current one gets `aria-current`, for
  styling. A page with such a link does not show the corner button,
  which can also be turned off. Opening
  `/menu#lang-en` shows that page in English.
- **Saving is live at once**, without a publish. A new language is hidden until
  it is switched on.
- A translation replaces only exactly matching text, as plain text, never HTML.
- Removing the plugin deletes all translations. Turning it off keeps them.

Not translated: text the site's own scripts put together ("Open now, until
22.00"), text in images, the description for search engines, members-only pages.
Prices, numbers, web and email addresses are not listed.

| Folder | What |
|---|---|
| `shared/` | What counts as a text, and choosing a language. Server and browser must agree |
| `server/` | Reading texts from a page, storage, routes, the MCP server |
| `frontend/` | The script on public pages |
| `admin/` | The Translations page |

Storage keeps only declared fields, as text, numbers or yes/no: the lists are JSON
in text fields.

Tests: `src/__tests__/plugins/translationPlugin.test.ts`. Build:
`bun run instatic-plugin build examples/plugins/translation` (needs `zip`).
