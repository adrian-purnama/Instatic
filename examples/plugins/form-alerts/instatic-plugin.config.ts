import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'
import { MAIL_LINES } from './shared/message'

const adminLink = { name: 'adminLink', label: 'Link to the admin', sample: 'https://example.com/admin/data', kind: 'link' as const }
const lines = Array.from({ length: MAIL_LINES }, (_, index) => ({ name: `line${index + 1}`, label: `Line ${index + 1} of your text`, sample: index === 0 ? 'Name: Budi' : '' }))

/** An email is a fixed template to Instatic. This one is nothing but the owner's text, a line at a time, and a link. */
const alertMail = (language: string, label: string, open: string) => ({
  key: `alert-${language}`, label, description: 'A new entry. Write its text in Form Alerts, not here.',
  variables: [{ name: 'subject', label: 'Your subject', sample: 'New entry in Contact' }, ...lines, adminLink],
  subject: '{subject}',
  body: `${lines.map(({ name }) => `{${name}}`).join('\n\n')}\n\n[${open}]({adminLink})`,
})
const manyMail = (language: string, label: string, subject: string, body: string) => ({
  key: `many-${language}`, label, description: 'One email instead of many, when a lot comes in at once.',
  variables: [{ name: 'count', label: 'How many', sample: '12' }, { name: 'table', label: 'Table', sample: 'Contact' }, adminLink],
  subject, body,
})

export default definePlugin({
  id: 'oursolution.form-alerts',
  name: 'Form Alerts',
  version: '1.0.0',
  description: 'Get an email or a Telegram message when a form is filled in or a table gets a new entry. You write the message.',
  icon: 'icon.svg',
  permissions: [
    permissions.adminNavigation,
    permissions.editorCode,
    permissions.cmsStorage,
    permissions.cmsRoutes,
    permissions.cmsHooks,
    permissions.cmsSchedule,
    permissions.mailSendExternal,
    permissions.cmsContentRead,
    permissions.networkOutbound,
  ],
  // The owner picks the tables in the plugin's own screen. It can read those and change none.
  contentAccess: [{ table: '@owner-granted', modes: ['read'] }],
  networkAllowedHosts: ['api.telegram.org'],
  settings: [
    { id: 'botToken', label: 'Telegram bot token', type: 'password', secret: true, description: 'Easier to set under Form Alerts, Settings, where it is also checked.' },
  ],
  mail: {
    templates: [
      alertMail('en', 'New entry (English)', 'Open the entry'),
      alertMail('id', 'New entry (Indonesian)', 'Buka datanya'),
      manyMail('en', 'Many new entries (English)', '{count} new entries in {table}', 'There are **{count}** new entries in {table}.\n\n[Open the table]({adminLink})'),
      manyMail('id', 'Many new entries (Indonesian)', '{count} data baru di {table}', 'Ada **{count}** data baru di {table}.\n\n[Buka tabelnya]({adminLink})'),
    ],
  },
  resources: [
    {
      id: 'config', title: 'Choices', uniqueField: 'key',
      fields: [{ id: 'key', label: 'Key', type: 'text', required: true }, { id: 'value', label: 'Value (JSON)', type: 'longtext' }],
    },
    {
      id: 'alerts', title: 'Alerts', uniqueField: 'key',
      fields: [{ id: 'key', label: 'Key', type: 'text', required: true }, { id: 'value', label: 'Alert (JSON)', type: 'longtext' }],
    },
    {
      // Which entry still has to be told to whom. Never what is in it.
      id: 'waiting', title: 'Waiting to be sent', uniqueField: 'key',
      fields: [
        { id: 'key', label: 'Key', type: 'text', required: true },
        { id: 'alertId', label: 'Alert', type: 'text' },
        { id: 'table', label: 'Table', type: 'text' },
        { id: 'entryId', label: 'Entry', type: 'text' },
        { id: 'channel', label: 'Email or Telegram', type: 'text' },
        { id: 'to', label: 'To', type: 'text' },
        { id: 'byHand', label: 'Added in the admin', type: 'boolean' },
        { id: 'since', label: 'Since', type: 'number' },
        { id: 'due', label: 'Next try', type: 'number' },
      ],
    },
    {
      id: 'results', title: 'Last results', uniqueField: 'key',
      fields: [
        { id: 'key', label: 'Alert and channel', type: 'text', required: true },
        { id: 'sentAt', label: 'Last sent', type: 'text' },
        { id: 'problem', label: 'Problem', type: 'text' },
      ],
    },
  ],
  adminPages: [
    { id: 'alerts', title: 'Form Alerts', navLabel: 'Form Alerts', icon: 'menu-icon.svg', content: { kind: 'app', heading: 'Form Alerts', entry: 'admin/alerts.js' } },
  ],
})
