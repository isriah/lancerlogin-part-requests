# Changelog

All notable changes to this plugin. Versions follow LancerLogin's release rules: stable `X.Y.Z`, beta `X.Y.Z-beta.N`. Full patch notes for each release are in [docs/releases](docs/releases/README.md).

Add a `## [X.Y.Z] - YYYY-MM-DD` entry above older entries for each stable or beta release.

## [1.6.1] - 2026-12-29

Requires LancerLogin Core `>=2.1.0-beta.16 <3.0.0` (module SDK `^1.12.0`), as 1.6.0. [Release notes](docs/releases/v1.6.1.md). No migration.

### Fixed

- Every manual reminder run has its own key. A run asked for in the same millisecond as an earlier one was accepted but never started.

## [1.6.0] - 2026-11-29

Requires LancerLogin Core `>=2.1.0-beta.16 <3.0.0` (module SDK `^1.12.0`). [Release notes](docs/releases/v1.6.0.md).

### Changed

- The ordering database's columns are matched to Part Requests' needs in Core's table on the Connection tab, by Notion's IDs, so they can have any names; Core can create a missing column or option. Existing databases are matched by name or by the IDs Part Requests recorded, with nothing to do.
- The Connection check and the Reminders check run by themselves once the columns they need are matched.
- A problem with a matched column is reported in Core's words; one with Created or Reminder sent stops reminders only.

## [1.5.1] - 2026-11-28

Requires LancerLogin Core `>=2.1.0-beta.14 <3.0.0` (module SDK `^1.10.0`). [Release notes](docs/releases/v1.5.1.md).

### Changed

- The **Stale-request reminders** switch on the Reminders tab and the **Carts** switch on the Connection tab name their saved state ("… are on", "… is off"). The reminders switch also names a change waiting for **Save settings**.

## [1.5.0] - 2026-11-28

Requires LancerLogin Core `>=2.1.0-beta.14 <3.0.0` (module SDK `^1.10.0`). [Release notes](docs/releases/v1.5.0.md).

### Changed

- Stale-request reminders find the member behind each Notion person through Core's people matching (`listNotionPeopleAccounts`), with no Notion request. Until it is set up in Core, pings go to the default recipients.

### Removed

- The People database on the Reminders tab, its check and its member ID column choice. Migration `0006_reminders_people_from_core.sql` drops those columns.

## [1.4.0] - 2026-11-27

Requires LancerLogin Core `>=2.1.0-beta.13 <3.0.0` (module SDK `^1.9.0`). [Release notes](docs/releases/v1.4.0.md).

### Added

- **Name on reminder comments** on the **Reminders** tab in **Settings > Modules > Part Requests**: Core's `NotionCommentNameField` for `part-requests`, the name Notion shows as the author of reminder comments. Core stores it; left blank, comments show Part Requests. Admin only, like the rest of the tab.

## [1.3.0] - 2026-11-27

Requires LancerLogin Core `>=2.1.0-beta.12 <3.0.0` (module SDK `^1.8.0`). [Release notes](docs/releases/v1.3.0.md).

### Added

- Stale-request reminders: the job `part-requests.reminders` comments on each Incomplete Request older than the threshold, mentioning its Orderer/Recipient, posts the same text in a Discord channel with pings, then sets Reminder sent. Mon, Wed and Fri at 15:00 in the installation's time zone by default, with a 2-day threshold and cooldown. Off until an Admin turns it on.
- The **Reminders** tab in **Settings > Modules > Part Requests**, and its routes under `/admin/part-requests/reminders`.
- Migration `0005_reminders.sql`: reminder settings, runs and items. None of it is backed up.
- The manifest declares `comments.create` and `pages.update` on `orders`, and an optional, read-only `people` binding (`retrieve`, `query`) for matching Notion people to members.

## [1.2.0] - 2026-11-27

Not published as a release of its own: 1.3.0 is the first release that includes it.

Requires LancerLogin Core `>=2.1.0-beta.12 <3.0.0` (module SDK `^1.8.0`). [Release notes](docs/releases/v1.2.0.md).

### Changed

- Notion goes through Core's shared connection (`services.notion`) with the `orders` binding. The token lives in **Settings > Integrations > Notion**; the plugin keeps none. The manifest declares `orders` with `retrieve`, `query` and `pages.create`, and users `list` and `retrieve`.
- A token saved by 1.1 moves to Core on first use (`importLegacyConnection`) and the plugin's copy is cleared. The columns stay, empty; no migration.
- The setup step and every public route depend on Core's connection, the `orders` binding and the layout verified for that data source. `POST /verify` takes `{}`.
- Notion calls now count against the scheduler's budget, like Discord.
- Requests answer `503 delivery_paused` while Core holds deliveries.

### Removed

- The plugin's Notion client, token entry, Replace and Remove, and `PUT /token`, `DELETE /token`, `POST /database` and `POST /connection`.

## [1.1.0] - 2026-11-09

Requires LancerLogin Core `>=2.1.0-beta.7 <3.0.0`. [Release notes](docs/releases/v1.1.0.md).

### Added

- **Generate pairing PIN** in **Settings > Modules > Part Requests > Paired devices**: an Admin chooses a member and gets the same one-time, 10-minute pairing PIN `/ordering-pin` makes, so a member without Discord can pair the extension. The PIN is shown once with its expiry, the site address and a Copy button. Each PIN is audited without the PIN, and generating is rate limited per Admin.
- `POST /admin/part-requests/pins`, the Admin route behind it.

### Changed

- `/ordering-pin` and the Admin page now make PINs through one shared function. The command's replies and rules are unchanged.

## [1.0.0] - 2026-11-09

First stable release. Requires LancerLogin Core `>=2.1.0-beta.7 <3.0.0`. [Release notes](docs/releases/v1.0.0.md).

### Added

- Part requests from the Robotics Part Requests Chrome extension into the team's Notion ordering database, with duplicate protection and a repeat warning.
- Pairing through `/ordering-pin` in Discord, with no LancerLogin sign-in for students, per-member device limits, self-revoke and per-device rate limits.
- Carts: open orders, including Incomplete Requests, and cart marks recording who built a cart. Carts fills store carts and never checks out. An Admin switch turns it off.
- **Settings > Modules > Part Requests** with Connection, Requests log and Paired devices, one-step token replacement, and messages when Notion rejects the token or access is lost.

### Fixed

- A connection missing Notion's Insert content capability now stays on Needs attention instead of flipping back to Connected after the next successful read.
