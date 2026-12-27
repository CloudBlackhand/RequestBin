# 0007: Accounts, workspaces and roles are optional, and the anonymous bin stays

Status: accepted. Narrows [0003](0003-two-independent-credentials.md), which said an account system was not planned.

## Context

Teams need to share endpoints, keep what they capture out of other people's hands, give a CI job its
own credential, and know who deleted what. The anonymous bin (an id plus a management token) cannot
express any of that: whoever holds the token is the owner, there is no revoking one person, and no
record of who did what.

The anonymous flow is also the product's best feature: open the page, get a URL in seconds, no
signup. The CLI and the self-hosted installs that exist today depend on it.

## Decision

**Authentication is a mode, and the default is today's behavior.** `AUTH_MODE`:

- `off` (default): no accounts, no account routes. Nothing changes for existing installs.
- `optional`: accounts exist, and anonymous bins still work next to workspace bins.
- `required`: only a signed-in user or an API key can create bins. Capture URLs stay public, because
  webhook providers cannot sign in.

**Accounts are local.** E-mail and password, hashed with scrypt (parameters stored with the hash so
they can be raised later). The first account created on an empty install becomes the owner of the
first workspace; after that, people join only through an invite. An invite is a single-use link
the inviter copies and sends by any channel, so the install needs no mail server. OIDC and SSO are
a separate, later decision.

**A session is an opaque random token** sent as `Authorization: Bearer`, stored hashed with an
expiry. Cookies would need credentialed CORS and CSRF protection, and the dashboard and the API are
usually different origins. The dashboard keeps the token in `localStorage`, as it already does for
management tokens; captured content is rendered as inert text behind a CSP, which is what protects
it.

**A workspace is the unit of isolation and of a project.** A team that wants projects makes one
workspace per project. Every bin made while signed in belongs to exactly one workspace. A user has
one role per workspace:

| Role   | Bins and requests                                     | Members, invites, API keys, settings, audit                    |
| ------ | ----------------------------------------------------- | -------------------------------------------------------------- |
| viewer | read, search, export                                  | none                                                           |
| member | viewer, plus create, edit the response, clear, delete | none                                                           |
| admin  | member                                                | manage members up to admin, keys, settings, read the audit log |
| owner  | admin                                                 | also manage owners and delete the workspace                    |

A workspace always has at least one owner.

**API keys belong to a workspace**, carry the role `viewer` or `member` (never more, so a leaked key
cannot manage people or mint more keys), are shown once, stored hashed, and can be revoked or
expire. They work wherever a session works for bins.

**The management token keeps working for anonymous bins, and workspace bins have none.** A token is
a capability nobody can take back: if workspace bins had one, removing a person would not remove
their access, and nothing could say who did what. So a bin made in a workspace is reached only
through a role (a session or an API key), and the token field is empty. Anonymous bins, the CLI and
the existing dashboard links behave exactly as before. Authorization runs through one function that
answers "may this caller do this to this bin?" for a token, a session or an API key; a session never
opens an anonymous bin, and a test walks every bin route against every role to prove none skips it.

**Isolation is checked in the backend**, on every read and write, by workspace id taken from the
record, never from the request. Unknown, foreign and forbidden answer the same 404/401 shape used
today so ids cannot be probed.

**Search can span a workspace.** Viewers can already search inside one bin; a workspace search
runs the same matcher over every bin of the workspace and says which bin each hit came from. It
inherits the same rule: credential header values and binary bodies are never searched.

**A bin can be shared read-only with someone outside.** A share is a random link, stored hashed,
that expires (seven days by default, thirty at most) and can be revoked — so unlike the management
token it is a capability that can be taken back, and its creation and revocation are audited in
workspace bins. Whoever can write the bin (a member, or the management token of an anonymous bin)
creates and revokes its shares. The link only ever reads: bin metadata and requests, always with
credentials redacted, because the shape of a webhook is what you share — not your secrets. A share
dies with its bin. This narrows the rule that workspace bins have no capability token: the share is
one, but a bounded, revocable, expiring and audited one, which is exactly what the management token
is not. Like every other credential, the share token travels in the Authorization header — never in
a URL path, because paths land in reverse-proxy access logs and a share leaked there is a live read
credential. The dashboard link carries it in the fragment for the same reason.

**An audit log records who did what**: sign-ins, member and role changes, invites, key creation and
revocation, bin creation, clearing and deletion, retention changes, share creation and revocation. It stores the actor, the action,
the target and the time, never request bodies or secrets. Admins read it; a workspace's retention
setting also limits how long its bins and audit entries are kept.

## Consequences

- Existing installs and the CLI need no change; `AUTH_MODE=off` is the default and a test keeps it
  that way.
- Passwords are now something to protect: login is rate limited per account and per address, hashes
  carry their parameters, and failures take the same time and give the same answer for unknown
  accounts and wrong passwords.
- Without a mail server there is no password reset by e-mail. An owner can reset a member's password
  by issuing a one-time link; a lost owner password is recovered with a command run on the server.
- Sessions in `localStorage` are readable by script. The CSP, inert rendering and the absence of any
  HTML injection path are what stand between that and an attacker.
- Retention per workspace makes the cleanup job aware of workspaces.
- Not covered, on purpose: SSO/OIDC, two-factor authentication, SCIM, billing, per-user quotas.
