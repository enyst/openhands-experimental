import { useTranslation } from "react-i18next";
import type { AllowedPeople } from "#/api/members-service/members-service.types";
import { SettingsInput } from "#/components/features/settings/settings-input";
import { I18nKey } from "#/i18n/declaration";

export interface Who {
  everyone: boolean;
  /** Names or member IDs as typed, with commas between. */
  names: string;
}

export const toWho = (people: AllowedPeople): Who =>
  people === "everyone"
    ? { everyone: true, names: "" }
    : { everyone: false, names: people.join(", ") };

export const toPeople = ({ everyone, names }: Who): AllowedPeople =>
  everyone
    ? "everyone"
    : names
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);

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
