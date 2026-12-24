import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'

export default definePlugin({
  id: 'oursolution.google-login',
  name: 'Google Login',
  version: '1.2.0',
  description: 'Lets visitors sign in to your website with their Google account. You need a Client ID and a Client Secret from Google.',
  icon: 'icon.svg',
  permissions: [
    permissions.cmsStorage,
    permissions.cmsRoutes,
    permissions.cmsRoutesPublic,
    permissions.cmsHooks,
    permissions.membersRead,
    permissions.membersWrite,
    permissions.membersSignin,
    permissions.visitorsIp,
    permissions.networkOutbound,
  ],
  networkAllowedHosts: ['oauth2.googleapis.com'],
  memberDataExport: true,
  settings: [
    {
      id: 'clientId', label: 'Google Client ID', type: 'text',
      description: 'It ends in .apps.googleusercontent.com.',
    },
    {
      id: 'clientSecret', label: 'Google Client Secret', type: 'password', secret: true,
      description: 'Google shows it only once, when you create it.',
    },
  ],
  setupSteps: [
    {
      title: 'Register your website at Google',
      text: 'Create a project, then give it a name and your email address. Choose "External" as the audience.',
      link: { label: 'Open Google', url: 'https://console.cloud.google.com/auth/overview' },
    },
    {
      title: 'Create a client',
      text: 'Click "Create client" and choose "Web application".',
      link: { label: 'Open Clients', url: 'https://console.cloud.google.com/auth/clients' },
    },
    {
      title: 'Add this address there',
      text: 'It goes under "Authorized redirect URIs". Leave "Authorized JavaScript origins" empty.',
      copy: '{site}/_instatic/plugins/oursolution.google-login/callback',
    },
    {
      title: 'Copy the two keys',
      text: 'Click "Create", paste the Client ID and the Client Secret below, and save.',
    },
    {
      title: 'Link your Google button',
      text: 'Give the button on your sign-in page this link, then publish the page.',
      copy: '/_instatic/plugins/oursolution.google-login/start',
    },
    {
      title: 'Try it, then open it to everyone',
      text: 'Until you click "Publish app" at Google, only the test users you add there can sign in.',
      link: { label: 'Open Audience', url: 'https://console.cloud.google.com/auth/audience' },
    },
  ],
  resources: [
    {
      id: 'accounts', title: 'Google accounts', uniqueField: 'googleId',
      fields: [
        { id: 'googleId', label: 'Google account id', type: 'text', required: true },
        { id: 'memberId', label: 'Member', type: 'text', required: true },
      ],
    },
    {
      id: 'progress', title: 'Progress', uniqueField: 'key',
      fields: [{ id: 'key', label: 'Key', type: 'text', required: true }, { id: 'value', label: 'Value', type: 'longtext' }],
    },
  ],
})
