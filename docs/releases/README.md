# Release notes

Every stable or beta release tag has a matching `vX.Y.Z.md` or `vX.Y.Z-beta.N.md` file in this directory. The release is published with it as the GitHub release body. Start with the heading `# <title from .github/plugin-release.json> vX.Y.Z`, then a plain-English summary, followed by **Bugs fixed**, **Features added** and **Features removed** (write `None.` for an empty section). Include update or repair instructions only when specific user action is required.

List each release below as `- [vX.Y.Z](vX.Y.Z.md) - one-line summary`.

- [v1.6.1](v1.6.1.md) - Every manual reminder run has its own key.
- [v1.6.0](v1.6.0.md) - The ordering database's columns are matched in Core's table instead of needing exact names.
- [v1.5.1](v1.5.1.md) - The reminders and Carts switches say whether they are on or off.
- [v1.5.0](v1.5.0.md) - Reminders use Core's people matching; the plugin's own People database setting is removed.
- [v1.4.0](v1.4.0.md) - Admins can choose the name Notion shows on reminder comments.
- [v1.3.0](v1.3.0.md) - Stale-request reminders: a Notion comment and a Discord ping for Incomplete Requests left too long.
- [v1.2.0](v1.2.0.md) - Uses Core's shared Notion connection; the token moves to Settings > Integrations > Notion by itself. Published as part of v1.3.0.
- [v1.1.0](v1.1.0.md) - Admins can generate a pairing PIN for a member, for members without Discord.
- [v1.0.0](v1.0.0.md) - First stable release: part requests, Discord pairing, Carts and the Admin pages.
