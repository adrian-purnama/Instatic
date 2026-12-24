import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'
import { UMAMI_SCRIPT_HOSTS, UMAMI_COLLECT_HOSTS } from './hosts'

export default definePlugin({
  id: 'fedier.umami',
  name: 'Umami Website Analytics',
  version: '1.1.1',
  description: 'Counts visits with Umami. Paste the tracking code from your Umami website settings.',
  icon: 'icon.svg',
  permissions: [permissions.cmsHooks, permissions.frontendAssets],
  // A published page only loads scripts from, and sends data to, hosts named here.
  networkAllowedHosts: [...UMAMI_SCRIPT_HOSTS, ...UMAMI_COLLECT_HOSTS],
  frontend: { assets: [], origins: { scripts: [...UMAMI_SCRIPT_HOSTS] } },
  settings: [
    {
      id: 'trackingCode',
      label: 'Umami tracking code',
      description: 'The whole <script> line. Leave empty to stop counting.',
      type: 'textarea',
    },
    {
      id: 'recorderCode',
      label: 'Umami recorder code (optional)',
      description: 'For replays and heatmaps.',
      type: 'textarea',
    },
  ],
  setupSteps: [
    {
      title: 'Add your website in Umami',
      text: 'Open your Umami, go to Settings, then Websites, and click "Add website". Enter your domain without https://.',
    },
    {
      title: 'Copy the tracking code',
      text: 'Click "Edit" next to your website, open "Tracking code" and copy the whole <script> line.',
    },
    { title: 'Paste it below and save' },
    {
      title: 'Optional: replays and heatmaps',
      text: 'Turn them on in Umami, on the same page, and paste the recorder code below too.',
    },
    {
      title: 'Publish your website',
      text: 'Counting starts with the next publish. Members-only pages are not counted.',
    },
  ],
})
