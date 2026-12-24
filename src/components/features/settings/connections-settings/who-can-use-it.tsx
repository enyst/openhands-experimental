import { useTranslation } from "react-i18next";
import type {
  AllowedPeople,
  PeopleRequest,
} from "#/api/members-service/members-service.types";
import { SettingsInput } from "#/components/features/settings/settings-input";
import { I18nKey } from "#/i18n/declaration";

export interface Who {
  everyone: boolean;
  /** Names or member IDs as typed, with commas between. */
  names: string;
}

/** A name the field can hold; an ID when the name is shared or has a comma. */
const labelOf = (
  person: { id: string; name: string },
  people: { name: string }[],
) =>
  person.name.includes(",") ||
  people.filter(({ name }) => name === person.name).length > 1
    ? person.id
    : person.name;

export const toWho = (people: AllowedPeople): Who =>
  people === "everyone"
    ? { everyone: true, names: "" }
    : {
        everyone: false,
        names: people.map((person) => labelOf(person, people)).join(", "),
      };

/** What to send; `known` keeps people already allowed by their ID. */
export function toPeopleRequest(
  { everyone, names }: Who,
  known: AllowedPeople = [],
): PeopleRequest {
  if (everyone) return "everyone";
  const people = known === "everyone" ? [] : known;
  return names
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .map(
      (entry) =>
        people.find((person) => labelOf(person, people) === entry)?.id ?? entry,
    );
}

export function WhoCanUseIt({
  value,
  onChange,
}: {
  value: Who;
  onChange: (value: Who) => void;
}) {
  const { t } = useTranslation("openhands");
  return (
    <fieldset className="flex flex-col gap-3 text-sm">
      <legend className="mb-3">{t(I18nKey.CONNECTIONS$WHO)}</legend>
      {[false, true].map((everyone) => (
        <label key={String(everyone)} className="flex items-center gap-2">
          <input
            type="radio"
            name="who-can-use-it"
            data-testid={everyone ? "who-everyone" : "who-listed"}
            checked={value.everyone === everyone}
            onChange={() => onChange({ ...value, everyone })}
          />
          {t(
            everyone
              ? I18nKey.CONNECTIONS$WHO_EVERYONE
              : I18nKey.CONNECTIONS$WHO_LISTED,
          )}
        </label>
      ))}
      {value.everyone ? null : (
        <SettingsInput
          testId="who-names"
          label={t(I18nKey.CONNECTIONS$WHO_NAMES)}
          type="text"
          value={value.names}
          onChange={(names) => onChange({ ...value, names })}
        />
      )}
      <p className="text-xs text-muted">{t(I18nKey.CONNECTIONS$WHO_NOTE)}</p>
    </fieldset>
  );
}
