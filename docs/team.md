# Running RequestBin for a team

Out of the box, RequestBin is anonymous: anyone who reaches the app can create a bin, and a
bin belongs to whoever holds its management token. That is the right shape for a personal or
throwaway install. When a team shares one install, you usually want accounts instead — people
you can invite, bins that belong to the team rather than to a token, keys for automation, and
a record of who did what. That is what `AUTH_MODE` turns on, and this document is how to run it.

The design is laid out in [ADR-0007](adr/0007-accounts-workspaces-and-roles.md); this page is
the operational view.

## Choosing the mode

| `AUTH_MODE`     | What it means                                                                      |
| --------------- | ---------------------------------------------------------------------------------- |
| `off` (default) | No accounts at all. Exactly the pre-2.0 behavior.                                  |
| `optional`      | Accounts and workspaces exist next to anonymous bins. Both can be created.         |
| `required`      | Creating a bin requires a signed-in account, and every bin belongs to a workspace. |

Two things stay true in every mode:

- **Capture endpoints never need credentials.** `POST /b/{id}` is how webhooks get in; that does
  not change.
- **Existing anonymous bins keep working.** Their management tokens stay valid until the bins
  expire or are deleted, whatever the mode — `required` only governs creating _new_ bins.

In production (`NODE_ENV=production`), accounts need the PostgreSQL store: the API refuses to
start with `AUTH_MODE` set and no `DATABASE_URL`. SQLite-grade durability guarantees for sessions
and audit entries are not a thing in the in-memory store, so it is development-only.

```yaml
# compose.yml already passes these through; set them in .env or the environment
AUTH_MODE: required
SESSION_TTL_SECONDS: 604800 # one week, counted from sign-in; use does not extend it
```

## The first account, and everyone after

A fresh install has no accounts, and exactly one registration is open: the first person to visit
`/register` creates the first account. Registration closes permanently behind them — everyone
else joins **by invitation**, and there is no way to reopen open registration. This is
deliberate: the install never sits with a sign-up page strangers can use.

Invitations are links. There is no mail server dependency: an admin creates the link in the
workspace's Members tab and sends it over whatever channel the team already trusts. A link works
once, expires after a week, and can optionally be locked to an e-mail address. Whoever follows it
either creates their account right there or, if they already have one, joins after signing in.

## Roles

|                                                                | viewer | member | admin | owner |
| -------------------------------------------------------------- | :----: | :----: | :---: | :---: |
| read the workspace's bins, search across them                  |   ✓    |   ✓    |   ✓   |   ✓   |
| create bins, clear them, delete them, manage their share links |        |   ✓    |   ✓   |   ✓   |
| invite people, change roles, remove members                    |        |        |   ✓   |   ✓   |
| manage API keys, read the audit log, change retention          |        |        |   ✓   |   ✓   |
| delete the workspace                                           |        |        |       |   ✓   |

A workspace always has at least one owner — the last one cannot leave, be demoted or be removed.

Access follows from the role, not from anything the person holds. Removing someone from the
workspace ends their access to its bins with the next request they make; there is no token of
theirs to hunt down.

## API keys

Automation (CI, a forwarder, a sync job) acts on the workspace through keys, created in the
**API keys** tab. A key carries a role of at most `member` — it can read and write bins, but it
can never manage people, keys or settings, so a leaked key cannot escalate. Keys are shown once
at creation, stored as hashes, can carry an expiry of up to a year, and revoking one takes effect
on the next call. They die with their workspace.

Anywhere the CLI takes a token, a key works:

```sh
requestbin requests <bin-id> --token rbk_...
```

## The audit log

Admins read it in the workspace's **Audit log** tab: sign-ins, invitations, joins, role changes,
removals, key creation and revocation, bin creation, clearing and deletion, share links, retention
changes. Each entry carries the actor — a person's e-mail or a key's name — the target and the
time. Secrets, tokens, passwords and request bodies are never written, and there is a test that
serializes the entire log hunting for them.

## Retention

Bins already expire on their own TTL. A workspace can additionally cap how long it keeps anything
— bins _and_ audit entries — in **Settings**. The cap is enforced by a periodic job that deletes
what is past it, physically: there is no tombstone and no undo, which is the point of retention.
Workspaces without a cap keep everything until the bins' own expiry.

## Share links

Sometimes someone outside the team needs to see a webhook — a provider's support, a contractor.
A share link (the **Share** button in a bin's header) opens a read-only view of that one bin:
requests with credentials always masked, no replay, no editing, no stream. Links expire (seven
days by default, thirty at most), can be revoked with immediate effect, and creating or revoking
one is audited in workspace bins. Anonymous bins can be shared too — useful when you want to show a bin
without handing out its management token, which is full control.

Unknown, expired and revoked links are indistinguishable, so a link cannot be probed.

## Operational notes

- **Passwords** are scrypt hashes with the parameters embedded, rehashed on login when the
  parameters are raised. There is no password reset flow — an admin removes the person and
  re-invites them.
- **Sessions** are opaque tokens, stored hashed, expiring after `SESSION_TTL_SECONDS`. Signing
  out kills the session server-side. Changing a password signs out every other session.
- **Login is rate limited** per account and per address, and an unknown account costs the same
  scrypt work as a known one, so timing does not reveal which e-mails exist.
- **Sign-ins are audited into every workspace the person belongs to**, so each team sees its own
  members' activity and nothing about other workspaces.
- **Deleting a workspace deletes everything in it** — bins, requests, keys, invitations and audit
  entries — immediately and permanently.
- **Strangers cannot probe workspaces.** To someone without access, a workspace that exists is
  indistinguishable from one that does not, and the same holds for bins, shares and invitations.

## Upgrading an anonymous install

Flipping `AUTH_MODE` on an install that already has anonymous bins is safe: those bins belong to
nobody and keep working by token until they expire. Nothing is migrated — workspaces only ever
contain bins created after the flip. Most teams run `optional` during the transition and move to
`required` once everyone is in.
