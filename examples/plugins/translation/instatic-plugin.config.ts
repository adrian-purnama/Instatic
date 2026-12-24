import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'

export default definePlugin({
  id: 'fedier.translation',
  name: 'Translation',
  version: '1.3.1',
  description: 'Offer your website in more languages. Add a language, fill in each text, and visitors can switch.',
  icon: 'icon.svg',
  permissions: [
    permissions.adminNavigation,
    permissions.editorCode,
    permissions.cmsHooks,
    permissions.cmsStorage,
    permissions.cmsRoutes,
    permissions.cmsRoutesPublic,
    permissions.frontendAssets,
  ],
  frontend: {
    assets: [{ kind: 'script', src: 'frontend/translate.js', placement: 'head-end', strategy: 'defer' }],
  },
  resources: [
    {
      id: 'pages',
      title: 'Texts per page',
      uniqueField: 'key',
      fields: [
        { id: 'key', label: 'Key', type: 'text', required: true },
        { id: 'path', label: 'Path', type: 'text', required: true },
        { id: 'content', label: 'Title, language and texts (JSON)', type: 'longtext', required: true },
      ],
    },
    {
      id: 'languages',
      title: 'Languages',
      uniqueField: 'code',
      fields: [
        { id: 'code', label: 'Code', type: 'text', required: true },
        { id: 'enabled', label: 'Visible to visitors', type: 'boolean' },
        { id: 'texts', label: 'Translations (JSON)', type: 'longtext' },
      ],
    },
    {
      id: 'config',
      title: 'Choices',
      uniqueField: 'key',
      fields: [
        { id: 'key', label: 'Key', type: 'text', required: true },
        { id: 'base', label: 'Base language', type: 'text' },
        { id: 'side', label: 'Side of the language button', type: 'text' },
        { id: 'secret', label: 'Secret of the chatbot link', type: 'text' },
      ],
    },
  ],
  adminPages: [
    {
      id: 'translations',
      title: 'Translations',
      navLabel: 'Translations',
      icon: 'menu-icon.svg',
      content: { kind: 'app', heading: 'Translations', entry: 'admin/translations.js' },
    },
  ],
})
