import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'

export default definePlugin({
  id: 'oursolution.google-login',
  name: 'Google Login',
  version: '1.0.0',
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
      description: 'It ends in .apps.googleusercontent.com. To see the address Google asks for, open /_instatic/plugins/oursolution.google-login/setup on your website.',
    },
    {
      id: 'clientSecret', label: 'Google Client Secret', type: 'password', secret: true,
      description: 'Google shows it only once, when you create it.',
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
