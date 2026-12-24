import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'
import { UMAMI_SCRIPT_HOSTS, UMAMI_COLLECT_HOSTS } from './hosts'

export default definePlugin({
  id: 'fedier.umami',
  name: 'Umami Website Analytics',
  version: '1.1.0',
  description: 'Counts visits with Umami. Paste the tracking code from your Umami website settings.',
  permissions: [permissions.cmsHooks, permissions.frontendAssets],
  // A published page only loads scripts from, and sends data to, hosts named here.
  networkAllowedHosts: [...UMAMI_SCRIPT_HOSTS, ...UMAMI_COLLECT_HOSTS],
  frontend: { assets: [], origins: { scripts: [...UMAMI_SCRIPT_HOSTS] } },
  settings: [
    {
      id: 'trackingCode',
      label: 'Umami tracking code',
      description: 'The <script> line from Umami: Settings, Websites, Edit, Tracking code. Leave empty to stop counting.',
      type: 'textarea',
    },
    {
      id: 'recorderCode',
      label: 'Umami recorder code (optional)',
      description:
        'For replays and heatmaps. Turn them on in Umami, on the same page, and paste the Recorder code here. It needs the tracking code above too.',
      type: 'textarea',
    },
  ],
})
