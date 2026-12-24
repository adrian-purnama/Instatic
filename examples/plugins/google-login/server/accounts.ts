/** Which member a Google account belongs to. Remembered by Google's own id, never by address. */
import type { PluginMemberRecord, ServerPluginApi, ServerPluginMember } from '@instatic-cms/plugin-sdk'
import type { GoogleAccount } from './google'

export type AccountProblem = 'closed' | 'suspended' | 'confirm'

const PAGE = 200

export function createAccounts(api: ServerPluginApi) {
  const accounts = api.cms.storage.collection('accounts')
  const progress = api.cms.storage.collection('progress')
  const { members } = api.cms

  async function linked(googleId: string): Promise<PluginMemberRecord | null> {
    const record = await accounts.getByKey(googleId)
    if (!record) return null
    const member = await members.get({ id: String(record.data.memberId) })
    if (!member) await accounts.delete(record.id)
    return member
  }

  /** The links of these members, erased. */
  async function forget(memberIds: string[]): Promise<void> {
    if (memberIds.length === 0) return
    for (;;) {
      const { records } = await accounts.list({ filter: { memberId: { in: memberIds } }, limit: PAGE })
      for (const record of records) await accounts.delete(record.id)
      if (records.length < PAGE) return
    }
  }

  return {
    /** The member to sign in, or why not. `current` is who is signed in on this browser already. */
    async memberFor(account: GoogleAccount, current: ServerPluginMember | null): Promise<{ memberId: string } | { problem: AccountProblem }> {
      const known = await linked(account.id)
      if (known) return known.status === 'active' ? { memberId: known.id } : { problem: 'suspended' }

      let member = await members.get({ email: account.email })
      let created = false
      if (!member) {
        if ((await members.signInSettings()).signupMode !== 'open') return { problem: 'closed' }
        ;({ member, created } = await members.ensure({ email: account.email }))
      }
      if (member.status !== 'active') return { problem: 'suspended' }
      // Someone else's account, unless Google vouches for the address or they are signed in to it.
      if (!created && !account.ownsAddress && current?.id !== member.id) return { problem: 'confirm' }

      const link = await accounts.createIfAbsent({ googleId: account.id, memberId: member.id })
      return { memberId: String(link.record.data.memberId) }
    },

    forget,

    /** Members who were deleted while the plugin was not running. */
    async forgetDeleted(): Promise<void> {
      const { record } = await progress.createIfAbsent({ key: 'deleted-members', value: '' })
      let cursor = String(record.data.value ?? '') || null
      for (;;) {
        const page = await members.deletedSince(cursor, { limit: PAGE })
        await forget(page.ids)
        if (page.nextCursor === cursor) return
        cursor = page.nextCursor
        await progress.update(record.id, { key: 'deleted-members', value: cursor ?? '' })
      }
    },

    async exportOf(memberId: string): Promise<{ googleAccountId: unknown; connectedAt: string }[]> {
      const { records } = await accounts.list({ filter: { memberId } })
      return records.map((record) => ({ googleAccountId: record.data.googleId, connectedAt: record.createdAt }))
    },
  }
}
