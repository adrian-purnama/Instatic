import type { ServerPluginApi } from '@instatic-cms/plugin-sdk'
import { readCodes } from './trackingCode'

export async function activate(api: ServerPluginApi): Promise<void> {
  const setting = (id: string) => String(api.cms.settings.get(id) ?? '')
  const read = () => readCodes(setting('trackingCode'), setting('recorderCode'))
  const reportProblems = () => {
    for (const problem of read().problems) api.plugin.log(problem)
  }

  reportProblems()
  // Awaited, so a refused registration fails the install instead of passing silently.
  await api.cms.hooks.on('settings.changed', reportProblems)
  await api.cms.hooks.filter('publish.html', (html: string) => {
    const { tags } = read()
    const end = tags ? html.search(/<\/head>/i) : -1
    return end < 0 ? html : html.slice(0, end) + tags + html.slice(end)
  })
}
