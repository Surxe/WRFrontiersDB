# wrfdb-common

What several apps share. Only `apps/db-build`, `apps/textures` and the Orchestrator's new
pipeline use it yet; the others switch to it during the migration (`docs/migration-plan.md`).

| Module              | What it does                                                                        |
| ------------------- | ----------------------------------------------------------------------------------- |
| `settings`          | One settings class per concern; secrets come from files, never from the environment |
| `profiles`          | Where an environment's outputs go, and the check that they are its own              |
| `state`             | Reads and writes the state snapshots                                                |
| `storage`           | Files in a folder or a bucket, never overwritten (needs the extra `storage`)        |
| `database`          | Opens a release's database, and refuses an unfinished or mismatched one             |
| `redaction`         | Masks every loaded secret in logs and reports                                       |
| `slugs`             | The slug of each object's page                                                      |
| `names`             | Finds the object a name means, for the bot and for discount announcements           |
| `abbreviations`     | Shorthand for words of a name (`r bulg 2`)                                          |
| `announced_aliases` | Other names the announcements have used for an item                                 |

Logging without secrets, with loguru or the standard library:

```python
logger.remove()
logger.add(RedactedStream(sys.stderr))
```

## Settings and secrets

<!-- settings: written by python -m wrfdb_common.settings_docs -->

| Secret file | What it is | Read by |
| --- | --- | --- |
| `/run/secrets/steam_username` | SteamSettings: Account name | pipeline |
| `/run/secrets/steam_password` | SteamSettings: Password, needed when the remembered login has expired | pipeline |
| `/run/secrets/discord_bot_token` | DiscordSettings: Token of the environment's own bot | bot |
| `/run/secrets/smtp_user` | RunReportSettings: Sending account, also the From address | pipeline |
| `/run/secrets/smtp_password` | RunReportSettings: Its app password | pipeline |
| `/run/secrets/email_to` | RunReportSettings: Recipient; secret because it is a personal address | pipeline |
| `/run/secrets/github_token` | GitHubSettings: Fine-grained token, limited to starting this repository's workflows | pipeline |
| `/run/secrets/jev_api_key` | JevSettings: API key | pipeline |
| `/run/secrets/assets_key_id` | AssetStorageSettings: Id of the token that may write to the bucket | pipeline |
| `/run/secrets/assets_secret_key` | AssetStorageSettings: Its secret key | pipeline |
| `/run/secrets/databases_key_id` | DatabaseStorageSettings: Id of the token that may write to the bucket | pipeline |
| `/run/secrets/databases_secret_key` | DatabaseStorageSettings: Its secret key | pipeline |
| `/run/secrets/production_databases_key_id` | ProductionStateSettings: Id of a token that may only read the bucket | pipeline |
| `/run/secrets/production_databases_secret_key` | ProductionStateSettings: Its secret key | pipeline |

| Variable | What it is | Default | Read by |
| --- | --- | --- | --- |
| `GUILD_IDS` | DiscordSettings: Servers to register the commands in, comma-separated; none means everywhere | none | bot |
| `SMTP_HOST` | RunReportSettings: Mail server | `smtp.gmail.com` | pipeline |
| `SMTP_PORT` | RunReportSettings: Its port (587 is STARTTLS) | `587` | pipeline |
| `DATABASES_STORE` | DestinationSettings: The environment's private store of databases and state snapshots | required | pipeline |
| `ASSETS_STORE` | DestinationSettings: The environment's public store of images, models and maps | required | pipeline |
| `PRODUCTION_DATABASES_STORE` | DestinationSettings: Production's private store, which staging and dev read; required there | none | pipeline |
| `STORAGE_ENDPOINT` | AssetStorageSettings: S3 address of the storage account | required | pipeline |
| `STORAGE_ENDPOINT` | DatabaseStorageSettings: S3 address of the storage account | required | pipeline |
| `STORAGE_ENDPOINT` | ProductionStateSettings: S3 address of the storage account | required | pipeline |

<!-- /settings -->

Secrets that only GitHub holds, and no settings class reads: the Cloudflare Workers token, and
the Site build's storage token.
