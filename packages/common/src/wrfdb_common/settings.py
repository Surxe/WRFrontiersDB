"""Settings and secrets, one class per concern (ADR-0003, G-0003-2; ADR-0022).

A service creates only the classes it uses, so it needs only their secrets. A secret is a
`Secret` field, read from the file of that name in /run/secrets. Every other field is read
from the environment variable of its name, which `deploy/<environment>/settings.env` sets.

After a change here: `python -m wrfdb_common.settings_docs` rewrites the list in the README.
"""

from typing import Annotated, Any, ClassVar

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import (
    BaseSettings,
    EnvSettingsSource,
    NoDecode,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

from wrfdb_common.redaction import add_secret

Secret = Annotated[SecretStr, Field(min_length=1)]


class _EnvironmentWithoutSecrets(EnvSettingsSource):
    def __call__(self) -> dict[str, Any]:
        values = super().__call__()
        for name in secret_names(self.settings_cls):
            if name in values:
                raise ValueError(
                    f"{name.upper()} is an environment variable, which every child process inherits. "
                    f"It must be a file, /run/secrets/{name} (ADR-0022)."
                )
        return values


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        secrets_dir="/run/secrets",
        env_ignore_empty=True,
        frozen=True,
        # Otherwise the error for one missing field prints the values of all the others.
        hide_input_in_errors=True,
    )

    read_by: ClassVar[tuple[str, ...]]
    """The services that create this class."""

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        sources = (init_settings, _EnvironmentWithoutSecrets(settings_cls))
        return (*sources, file_secret_settings) if secret_names(settings_cls) else sources

    def model_post_init(self, context: Any) -> None:
        for name in secret_names(type(self)):
            add_secret(getattr(self, name).get_secret_value())


def secret_names(settings_cls: type[BaseSettings]) -> list[str]:
    return [name for name, field in settings_cls.model_fields.items() if field.annotation is SecretStr]


class SteamSettings(Settings):
    """The account that downloads the game."""

    read_by = ("pipeline",)

    steam_username: Secret = Field(description="Account name")
    steam_password: Secret = Field(description="Password, needed when the remembered login has expired")


class DiscordSettings(Settings):
    """The Discord bot's identity."""

    read_by = ("bot",)

    discord_bot_token: Secret = Field(description="Token of the environment's own bot")
    guild_ids: Annotated[tuple[int, ...], NoDecode] = Field(
        default=(), description="Servers to register the commands in, comma-separated; none means everywhere"
    )

    @field_validator("guild_ids", mode="before")
    @classmethod
    def _split(cls, value: Any) -> Any:
        return [part.strip() for part in value.split(",") if part.strip()] if isinstance(value, str) else value


class RunReportSettings(Settings):
    """The email sent after each pipeline run."""

    read_by = ("pipeline",)

    smtp_host: str = Field(default="smtp.gmail.com", description="Mail server")
    smtp_port: int = Field(default=587, description="Its port (587 is STARTTLS)")
    smtp_user: Secret = Field(description="Sending account, also the From address")
    smtp_password: Secret = Field(description="Its app password")
    email_to: Secret = Field(description="Recipient; secret because it is a personal address")


class GitHubSettings(Settings):
    """Starting the Site's deployment workflow."""

    read_by = ("pipeline",)

    github_token: Secret = Field(description="Fine-grained token, limited to starting this repository's workflows")


class JevSettings(Settings):
    """The classifier that maps an announced name the shared matcher refuses (ADR-0017)."""

    read_by = ("pipeline",)

    jev_api_key: Secret = Field(description="API key")


class DestinationSettings(Settings):
    """Where the pipeline's outputs go: `folder:<path, from WRF_ROOT>` or `bucket:<name>`.

    Read through `wrfdb_common.profiles`, which checks that they are the environment's own.
    """

    read_by = ("pipeline",)

    databases_store: str = Field(description="The environment's private store of databases and state snapshots")
    assets_store: str = Field(description="The environment's public store of images, models and maps")
    production_databases_store: str | None = Field(
        default=None, description="Production's private store, which staging and dev read; required there"
    )


class AssetStorageSettings(Settings):
    """Access to the public bucket of images, models and maps (ADR-0020)."""

    read_by = ("pipeline",)

    storage_endpoint: str = Field(description="S3 address of the storage account")
    assets_key_id: Secret = Field(description="Id of the token that may write to the bucket")
    assets_secret_key: Secret = Field(description="Its secret key")


class DatabaseStorageSettings(Settings):
    """Access to the environment's own private bucket of databases and state snapshots (ADR-0012, ADR-0015)."""

    read_by = ("pipeline",)

    storage_endpoint: str = Field(description="S3 address of the storage account")
    databases_key_id: Secret = Field(description="Id of the token that may write to the bucket")
    databases_secret_key: Secret = Field(description="Its secret key")


class ProductionStateSettings(Settings):
    """Access to production's private bucket, as staging and dev read it (ADR-0012, decision 10)."""

    read_by = ("pipeline",)

    storage_endpoint: str = Field(description="S3 address of the storage account")
    production_databases_key_id: Secret = Field(description="Id of a token that may only read the bucket")
    production_databases_secret_key: Secret = Field(description="Its secret key")
