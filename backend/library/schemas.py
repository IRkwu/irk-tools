from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator

MAX_WORD_LENGTH = 200
MAX_CHECKED_WORDS = 100_000


CatalogIcon = Literal[
    "folder", "box", "star", "heart", "flag", "tag",
    "bookmark", "pin", "bell", "bulb", "briefcase", "calendar",
    "clock", "chart", "target", "clipboard", "mail", "building",
    "coin", "presentation", "book", "graduation", "pencil", "notes",
    "flask", "atom", "globe", "calculator", "language", "scale",
    "dice", "gamepad", "crosshair", "sword", "shield", "crown",
    "map", "castle", "potion", "skull", "ghost", "trophy",
    "mic", "podcast", "headphones", "music", "wave", "speaker",
    "radio", "video", "film", "tv", "camera", "user",
    "users", "chat", "phone", "smile", "medical", "gift",
    "home", "car", "plane", "bike", "tree", "leaf",
    "mountain", "sun", "moon", "coffee", "food", "paw",
]


class CatalogCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=40)
    icon: CatalogIcon = "folder"


class CatalogUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=40)
    icon: CatalogIcon | None = None

    @model_validator(mode="after")
    def has_changes(self) -> CatalogUpdate:
        if self.name is None and self.icon is None:
            raise ValueError("Sin cambios")
        return self


class TranscriptSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_id: str = Field(min_length=1, max_length=64)
    catalog_id: str | None = None


class TranscriptUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1, max_length=120)
    catalog_id: str | None = None

    @model_validator(mode="after")
    def has_changes(self) -> TranscriptUpdate:
        if self.title is None and "catalog_id" not in self.model_fields_set:
            raise ValueError("Sin cambios")
        return self


class ConversationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=120)


class QuestionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    question: str = Field(min_length=1, max_length=2000)


class CatalogOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[str] = Field(max_length=1000)


class TranscriptOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    catalog: str = Field(min_length=1, max_length=64)
    ids: list[str] = Field(max_length=10000)


class VocabularyWord(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    text: str = Field(min_length=1, max_length=60)
    variant: str = Field(default="", max_length=60)


class VocabularyRejection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    word_id: str = Field(min_length=1, max_length=64)
    found: str = Field(min_length=1, max_length=1000)


class VocabularyMatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    transcript_id: str = Field(min_length=1, max_length=64)
    position: int = Field(ge=0)


class VocabularyApproval(VocabularyMatch):
    ranges: list[tuple[Annotated[int, Field(ge=0)], Annotated[int, Field(ge=0)]]] = Field(min_length=1)


class VocabularyChange(VocabularyRejection):
    approved: list[VocabularyApproval] = Field(min_length=1)
    ignored: list[VocabularyMatch] = Field(default_factory=list)


WordText = Annotated[str, Field(min_length=1, max_length=MAX_WORD_LENGTH, pattern=r"^\S+$")]
Seconds = Annotated[FiniteFloat, Field(ge=0)]


class VocabularyCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    words: list[tuple[WordText, Seconds, Seconds]] = Field(max_length=MAX_CHECKED_WORDS)


class VocabularyApply(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changes: list[VocabularyChange] = Field(min_length=1)
