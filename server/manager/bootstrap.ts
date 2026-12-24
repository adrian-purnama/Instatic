/**
 * Setting a site up for a hosting customer, through the Manager API.
 *
 *   POST /_instatic/manager/v1/bootstrap   — site, owner, Customer role,
 *                                            starter page and the customer's
 *                                            invitation, in one transaction
 *   POST /_instatic/manager/v1/invitations — a new invitation link for a
 *                                            customer who has not accepted
 *
 * The host keeps the Owner account: it has a password nobody knows and is
 * opened with one-time sign-in links (`loginLinks.ts`). The customer gets
 * the Customer role (Client, plus publishing pages and uploading media) and
 * chooses their own password from the invitation link.
 *
 * Bootstrap is safe to repeat: a host calls it after every deploy. It only
 * creates what is missing, and only issues an invitation for a customer
 * with no account yet, so a link already sent keeps working.
 */
import { isValidEmail } from '@core/utils/email'
import { Type } from '@core/utils/typeboxHelpers'
import { DELEGABLE_CAPABILITIES } from '@core/capabilities'
import type { CoreCapability } from '../auth/capabilities'
import { PASSWORD_RESET_PATH } from '../auth/passwordReset'
import { createSessionToken, hashPassword } from '../auth/tokens'
import { userInvitationLink } from '../auth/userInvitations'
import type { DbClient } from '../db/client'
import { notifySetupWrites, seedSiteAndOwner } from '../handlers/cms/setup'
import { requestAuditContext } from '../handlers/cms/shared'
import { createAuditEvent } from '../repositories/audit'
import { createCustomRole, listRoles, type Role } from '../repositories/roles'
import { serializeCollabAwareWrite } from '../repositories/rowWriteEvents'
import { getSetupStatus } from '../repositories/setup'
import {
  accountStateByEmail,
  createUserInvitationToken,
  storeUserInvitation,
  userHasPendingInvitation,
  type AccountState,
} from '../repositories/userInvitations'
import { issuePasswordResetToken, PASSWORD_RESET_LIFETIME_MS } from '../repositories/passwordResets'
import { findUserByEmail } from '../repositories/users'

export const CUSTOMER_ROLE_SLUG = 'customer'

/**
 * Every capability a role can be given, except `plugins.install`: the
 * customer runs their whole site but cannot upload, install or remove plugin
 * code. `roles.manage` stays with the Owner, as for every custom role.
 */
export function customerCapabilities(): CoreCapability[] {
  return DELEGABLE_CAPABILITIES.filter((capability) => capability !== 'plugins.install')
}

export const BootstrapBodySchema = Type.Object({
  siteName: Type.String({ minLength: 1, maxLength: 200 }),
  /** The host's own address for the Owner account. */
  ownerEmail: Type.String({ maxLength: 320 }),
  /** The customer, invited with the Customer role. */
  customerEmail: Type.String({ maxLength: 320 }),
}, { additionalProperties: false })

export const InvitationBodySchema = Type.Object({
  email: Type.String({ maxLength: 320 }),
}, { additionalProperties: false })

export interface IssuedInvitation {
  link: string
  expiresAt: string
}

/**
 * - "invited": the customer had no account; `invitation` holds their link.
 * - "pending": invited before and not accepted yet; no new link is made.
 * - "active": the customer has accepted and can sign in.
 */
export type CustomerState = 'invited' | 'pending' | 'active'

export interface BootstrapResult {
  /** True when this call created the site and its owner. */
  siteCreated: boolean
  customer: CustomerState
  invitation: IssuedInvitation | null
}

export class BootstrapError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'BootstrapError'
    this.status = status
    this.code = code
  }
}

function normalizedEmail(raw: string, label: string): string {
  const email = raw.trim().toLowerCase()
  if (!isValidEmail(email)) throw new BootstrapError(400, 'bad-request', `${label} is not a valid email address.`)
  return email
}

async function ensureCustomerRole(tx: DbClient): Promise<Role> {
  const existing = (await listRoles(tx)).find((role) => role.slug === CUSTOMER_ROLE_SLUG)
  // Kept as it is: the host may have changed it on purpose.
  if (existing) return existing
  return createCustomRole(tx, {
    name: 'Customer',
    slug: CUSTOMER_ROLE_SLUG,
    description: 'The site\'s customer: runs the whole site, but cannot install plugins.',
    capabilities: customerCapabilities(),
  })
}

async function invite(tx: DbClient, req: Request, origin: string, email: string, roleId: string): Promise<IssuedInvitation> {
  const { token, tokenHash, expiresAt } = await createUserInvitationToken()
  // Sign-in checks a password hash even for a pending account, so it holds
  // the hash of a password nobody knows.
  const passwordHash = await hashPassword(createSessionToken())
  const id = await storeUserInvitation(tx, { email, roleId, tokenHash, passwordHash, expiresAt })
  await createAuditEvent(tx, {
    actorUserId: null,
    action: 'user.invite',
    targetType: 'user',
    targetId: id,
    metadata: { roleId, delivery: 'link', source: 'manager' },
    ...requestAuditContext(req),
  })
  return { link: userInvitationLink(origin, token), expiresAt: expiresAt.toISOString() }
}

export async function bootstrapSite(
  db: DbClient,
  req: Request,
  origin: string,
  body: { siteName: string; ownerEmail: string; customerEmail: string },
): Promise<BootstrapResult> {
  const siteName = body.siteName.trim()
  if (!siteName) throw new BootstrapError(400, 'bad-request', 'siteName is empty.')
  const ownerEmail = normalizedEmail(body.ownerEmail, 'ownerEmail')
  const customerEmail = normalizedEmail(body.customerEmail, 'customerEmail')
  if (ownerEmail === customerEmail) {
    throw new BootstrapError(400, 'bad-request', 'The owner and the customer need different addresses.')
  }

  return serializeCollabAwareWrite(async () => {
    let homePageId: string | null = null
    const result = await db.transaction(async (tx): Promise<BootstrapResult> => {
      const status = await getSetupStatus(tx)
      if (status.needsSetup) {
        if (status.hasSite) {
          throw new BootstrapError(409, 'no-owner', 'The site exists but has no active owner. Fix it by hand.')
        }
        homePageId = await seedSiteAndOwner(tx, req, {
          siteName,
          email: ownerEmail,
          displayName: '',
          // Never used: the owner signs in with one-time links.
          passwordHash: await hashPassword(createSessionToken()),
        })
      }
      const role = await ensureCustomerRole(tx)
      const customer = await findUserByEmail(tx, customerEmail)
      if (!customer) {
        return {
          siteCreated: homePageId !== null,
          customer: 'invited',
          invitation: await invite(tx, req, origin, customerEmail, role.id),
        }
      }
      const pending = await userHasPendingInvitation(tx, customer.id)
      return { siteCreated: homePageId !== null, customer: pending ? 'pending' : 'active', invitation: null }
    })
    if (homePageId) notifySetupWrites(homePageId)
    return result
  })
}

/**
 * A new link for a customer who has not accepted yet; the old link stops
 * working. Refused once they have an active account: they sign in, or use
 * "Forgot password".
 */
export async function reissueInvitation(
  db: DbClient,
  req: Request,
  origin: string,
  body: { email: string },
): Promise<IssuedInvitation> {
  const email = normalizedEmail(body.email, 'email')
  return db.transaction(async (tx) => {
    const role = (await listRoles(tx)).find((item) => item.slug === CUSTOMER_ROLE_SLUG)
    if (!role) throw new BootstrapError(409, 'needs-bootstrap', 'This site has not been bootstrapped yet.')
    const user = await findUserByEmail(tx, email)
    if (user && !(await userHasPendingInvitation(tx, user.id))) {
      throw new BootstrapError(409, 'already-active', 'This customer has already accepted their invitation.')
    }
    return invite(tx, req, origin, email, role.id)
  })
}

export const PasswordResetBodySchema = Type.Object({
  email: Type.String({ maxLength: 320 }),
}, { additionalProperties: false })

/**
 * A link for the customer to choose a new password when they forgot theirs.
 * Handed to the host instead of emailed: a hosted site usually has no mail
 * set up, and the host has already checked who is asking. Only for the
 * customer's active account, never the owner. Same tokens as the sign-in
 * page's reset (one hour, single use), so it opens the same page.
 */
export async function issueCustomerPasswordReset(
  db: DbClient,
  req: Request,
  origin: string,
  body: { email: string },
): Promise<IssuedInvitation> {
  const email = normalizedEmail(body.email, 'email')
  const role = (await listRoles(db)).find((item) => item.slug === CUSTOMER_ROLE_SLUG)
  if (!role) throw new BootstrapError(409, 'needs-bootstrap', 'This site has not been bootstrapped yet.')
  const user = await findUserByEmail(db, email)
  if (!user || (await userHasPendingInvitation(db, user.id))) {
    throw new BootstrapError(409, 'not-active', 'This customer has not chosen a password yet: send the invitation again.')
  }
  if (user.role.slug === 'owner') {
    throw new BootstrapError(403, 'owner', 'The owner account is opened with a sign-in link, not a password.')
  }
  if (user.status !== 'active') {
    throw new BootstrapError(409, 'not-active', 'This account is suspended.')
  }
  const token = await issuePasswordResetToken(db, user.id)
  const url = new URL(PASSWORD_RESET_PATH, origin)
  url.searchParams.set('token', token)
  await createAuditEvent(db, {
    actorUserId: null,
    action: 'password.reset.request',
    targetType: 'user',
    targetId: user.id,
    metadata: { email: user.email, source: 'manager' },
    ...requestAuditContext(req),
  })
  return { link: url.toString(), expiresAt: new Date(Date.now() + PASSWORD_RESET_LIFETIME_MS).toISOString() }
}

export const CustomerStatusBodySchema = Type.Object({
  email: Type.String({ maxLength: 320 }),
}, { additionalProperties: false })

export interface CustomerStatus {
  /** True once bootstrap has created the site. */
  siteCreated: boolean
  /** `pending`: invited, link still usable; `expired`: invited, link too old. */
  customer: AccountState
  invitationExpiresAt: string | null
}

/**
 * Whether the customer has chosen their password yet. Read-only: the
 * host's dashboard asks on every visit.
 */
export async function customerStatus(db: DbClient, body: { email: string }): Promise<CustomerStatus> {
  const email = normalizedEmail(body.email, 'email')
  const [setup, account] = await Promise.all([getSetupStatus(db), accountStateByEmail(db, email)])
  return { siteCreated: setup.hasSite, customer: account.state, invitationExpiresAt: account.invitationExpiresAt }
}
