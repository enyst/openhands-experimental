import React from "react";
import { useTranslation } from "react-i18next";
import { BrandButton } from "#/components/features/settings/brand-button";
import { SettingsInput } from "#/components/features/settings/settings-input";
import { useConnectSlack } from "#/hooks/mutation/use-members-mutations";
import { I18nKey } from "#/i18n/declaration";
import { HelpLink } from "#/ui/help-link";
import { toPeopleRequest, WhoCanUseIt } from "./who-can-use-it";

const TOKEN_STARTS = { bot: "xoxb-", app: "xapp-" };

export function ConnectSlackForm({
  slackAppUrl,
  onCancel,
}: {
  slackAppUrl: string;
  onCancel: () => void;
}) {
  const { t } = useTranslation("openhands");
  const [botToken, setBotToken] = React.useState("");
  const [appToken, setAppToken] = React.useState("");
  const [who, setWho] = React.useState({ everyone: false, names: "" });
  const connect = useConnectSlack();
  const people = toPeopleRequest(who);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    connect.mutate({ bot_token: botToken, app_token: appToken, people });
  };

  return (
    <form
      data-testid="connect-slack-form"
      onSubmit={submit}
      className="flex max-w-lg flex-col gap-6"
    >
      <HelpLink
        testId="create-slack-app"
        size="settings"
        text={t(I18nKey.CONNECTIONS$CREATE_APP)}
        linkText={t(I18nKey.CONNECTIONS$OPEN_SLACK)}
        href={slackAppUrl}
      />
      <SettingsInput
        testId="slack-bot-token"
        labelClassName="shrink-0"
        label={t(I18nKey.CONNECTIONS$BOT_TOKEN)}
        hint={t(I18nKey.CONNECTIONS$BOT_TOKEN_HELP)}
        type="password"
        placeholder={TOKEN_STARTS.bot}
        value={botToken}
        onChange={setBotToken}
      />
      <SettingsInput
        testId="slack-app-token"
        labelClassName="shrink-0"
        label={t(I18nKey.CONNECTIONS$APP_TOKEN)}
        hint={t(I18nKey.CONNECTIONS$APP_TOKEN_HELP)}
        type="password"
        placeholder={TOKEN_STARTS.app}
        value={appToken}
        onChange={setAppToken}
      />
      <WhoCanUseIt value={who} onChange={setWho} />
      {connect.error ? (
        <p
          role="alert"
          data-testid="connect-slack-error"
          className="text-sm text-status-error"
        >
          {connect.error.message}
        </p>
      ) : null}
      <div className="flex gap-3">
        <BrandButton
          testId="connect-slack-submit"
          type="submit"
          variant="primary"
          isDisabled={
            !botToken.trim() ||
            !appToken.trim() ||
            !people.length ||
            connect.isPending
          }
        >
          {t(I18nKey.CONNECTIONS$CONNECT)}
        </BrandButton>
        <BrandButton type="button" variant="secondary" onClick={onCancel}>
          {t(I18nKey.BUTTON$CANCEL)}
        </BrandButton>
      </div>
      <p className="text-xs text-muted">{t(I18nKey.CONNECTIONS$KEPT)}</p>
    </form>
  );
}
