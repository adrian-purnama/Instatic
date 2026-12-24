# Google Login

Visitors sign in to your website with their Google account. You enter two things
from Google, a **Client ID** and a **Client Secret**, and put a link on your
sign-in page.

- [Tutorial](#tutorial)
- [The button](#the-button)
- [Who gets in](#who-gets-in)
- [Questions and problems](#questions-and-problems)
- [For developers](#for-developers)

It is for visitors of your website, not for your own admin sign-in. It needs an
Instatic version with the `members.signin` permission.

## Tutorial

### 1. Install the plugin

Open **Plugins**, upload `google-login.plugin.zip` and approve it.

One permission is marked dangerous: *Sign site members in*. That is what this
plugin is for. It never sees passwords.

### 2. Open the setup steps

Open **Plugins → Google Login → Settings** and click the **ⓘ** next to the name. It
shows the steps below, with your website's own address ready to copy.

The same steps, and which key is still missing, are on this page of your website:

```
https://YOUR-WEBSITE/_instatic/plugins/oursolution.google-login/setup
```

It lists every step in Google and shows your **Authorized redirect URI**, the exact
address with your own domain. Keep it open, you need it in step 4.

### 3. Prepare Google

1. Go to <https://console.cloud.google.com/auth/overview> and create a project,
   or choose one.
2. Follow the steps to register your app: its name, your email address, and
   **External** as the audience. You do not need to add any scopes.

### 4. Create the client

1. Open **Clients** and click **Create client**.
2. Application type: **Web application**.
3. Under **Authorized redirect URIs**, add the address from step 2. Copy it
   exactly. Leave **Authorized JavaScript origins** empty.
4. Click **Create** and copy the **Client ID** and **Client Secret**. Google shows
   the secret only this once.

### 5. Enter the keys

In your site, open **Plugins → Google Login → Settings**, paste both and save. The
setup page from step 2 now says *Entered* twice.

### 6. Add the button and publish

Put the [button](#the-button) on your sign-in page and publish.

### 7. Try it

Open your website in a private window and sign in. When it works, open
**Audience** in Google and click **Publish app**, so it is no longer in testing.

A change in Google can take from five minutes to a few hours to work.

## The button

It is an ordinary link, so it takes your own design and needs no script:

```html
<a href="/_instatic/plugins/oursolution.google-login/start" rel="nofollow">Sign in with Google</a>
```

The same link works for signing up. After signing in, a visitor goes to:

1. the page they were trying to open, when your sign-in page got it (`?next=`),
2. else the page in the link itself: `…/start?next=/my-page`,
3. else the "after signing in" page of your member settings,
4. else the home page.

Google's rules for the button: write "Sign in with Google", "Sign up with
Google" or "Continue with Google" (a translation is fine). If you show the logo,
use the coloured G on white, unchanged, and never the logo alone.

## Who gets in

| Visitor | What happens |
|---|---|
| Used Google here before | Signed in, also when their Google address has changed |
| Has an account with the same Gmail or company Google address | Signed in to that account |
| Has an account with the same address of another kind (Yahoo, say) | Signs in the usual way once, then uses the Google button on the same device. From then on Google is enough |
| New, and sign-up is **open** | Gets an account and is signed in |
| New, and sign-up is **closed** or **by invitation** | No account. They are told why |
| Suspended | Stays out |

Extra profile fields you require at sign-up stay empty for someone who joins with
Google. They can fill them in on their account page.

## Questions and problems

**Google says `redirect_uri_mismatch`.** The address in Google differs from the one
on the setup page. Compare them letter by letter, `https` and `www` included. If
you just added it, wait a little.

**"Signing in with Google is not ready on this website."** A key is missing or
Google refused it. Look at the setup page, then enter the secret again.

**The setup page shows no address.** Your website has no public address set on the
server (`PUBLIC_ORIGIN`).

**My website has a new domain.** Add the new address in Google too. Each address is
added separately, wildcards are not allowed.

**I lost the secret, or someone saw it.** In Google, open the client and click **Add
Secret**. Enter the new one in the plugin, try it, then disable and delete the old
one.

**Google shows my domain and not my website's name.** Google shows a name and logo
only after it has verified your brand. Signing in works without that.

**It stopped after a long time without visitors.** Google deletes a client that is not
used for six months. It emails you 30 days before, and you can restore it for about
30 days after.

**What is kept?** Google's id for the account and which member it belongs to. It is
in the member's data export and is erased when the member is deleted. Google's
name and picture are not kept. The visitor's IP address is used only to limit
attempts, for a minute, and is not stored.

## For developers

- `/start` sends the visitor to Google with a random `state` in a cookie of ten
  minutes. `/callback` checks it, trades the code for an ID token and answers with
  the member to sign in. Instatic makes the session (`docs/features/plugin-system.md`
  → "Site members").
- An existing account opens only when Google runs the address itself (`@gmail.com`,
  or a Workspace address with `hd`), or when the visitor is signed in to it already.
- Sandboxed: no admin code, no script on your pages, and calls only to
  `oauth2.googleapis.com`.

Build: `bun run instatic-plugin build examples/plugins/google-login` (needs the
`zip` command), which writes `google-login.plugin.zip`.
Test: `bun test src/__tests__/plugins/googleLoginPlugin.test.ts`. The fork's
`tsc -b` leaves `examples/` out, so type-check the plugin separately.
