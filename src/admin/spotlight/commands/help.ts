/**
 * Help commands — §4.15 of the Command Spotlight master plan.
 *
 * - Show keyboard shortcuts
 * - Open documentation
 * - Report an issue
 * - About Instatic
 * - Copy environment info (for bug reports)
 */

import type { Command } from '../types'
import { BRAND } from '@admin/brand'

export function getHelpCommands(): Command[] {
  return [
    {
      id: 'help.shortcuts',
      title: 'Show keyboard shortcuts',
      subtitle: 'Browse all keyboard shortcuts',
      group: 'help',
      iconName: 'command',
      keywords: ['shortcuts', 'keyboard', 'hotkeys', 'keybindings', 'help', 'cheatsheet'],
      workspaces: ['site'],
      run: async (ctx) => {
        ctx.closeSpotlight()
        const { useEditorStore } = await import('@site/store/store')
        useEditorStore.getState().openSettings('shortcuts')
      },
    },

    {
      id: 'help.documentation',
      title: 'Open documentation',
      subtitle: `Open ${BRAND.name} help`,
      group: 'help',
      iconName: 'book-open-solid',
      keywords: ['docs', 'documentation', 'help', 'guide', 'reference'],
      workspaces: ['any'],
      run: (ctx) => {
        ctx.closeSpotlight()
        window.open(BRAND.helpUrl, '_blank', 'noopener,noreferrer')
      },
    },

    {
      id: 'help.reportIssue',
      title: 'Report an issue',
      subtitle: 'Contact support to report a problem or ask for a feature',
      group: 'help',
      iconName: 'circle-alert-solid',
      keywords: ['report', 'issue', 'bug', 'feedback', 'support'],
      workspaces: ['any'],
      run: (ctx) => {
        ctx.closeSpotlight()
        window.open(BRAND.supportUrl, '_blank', 'noopener,noreferrer')
      },
    },

    {
      id: 'help.about',
      title: `About ${BRAND.name}`,
      subtitle: 'Version information and license',
      group: 'help',
      iconName: 'book-open-solid',
      keywords: ['about', 'version', 'license', 'info'],
      workspaces: ['any'],
      run: (ctx) => {
        ctx.closeSpotlight()
        // Navigate to About section in settings when available, else open docs
        window.open(BRAND.helpUrl, '_blank', 'noopener,noreferrer')
      },
    },

    {
      id: 'help.copyEnvInfo',
      title: 'Copy environment info',
      subtitle: 'Copy browser, OS, and version info for bug reports',
      group: 'help',
      iconName: 'copy-solid',
      keywords: ['copy', 'environment', 'info', 'debug', 'browser', 'version', 'bug report'],
      workspaces: ['any'],
      run: (ctx) => {
        ctx.closeSpotlight()
        const info = [
          `Instatic`,
          `Browser: ${navigator.userAgent}`,
          `Platform: ${navigator.platform}`,
          `URL: ${window.location.href}`,
          `Date: ${new Date().toISOString()}`,
        ].join('\n')
        navigator.clipboard?.writeText(info).catch((_err) => {
          // Clipboard API may be unavailable in non-secure contexts; silently ignore.
        })
      },
    },
  ]
}
