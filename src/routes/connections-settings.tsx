import React from "react";
import { useTranslation } from "react-i18next";
import type { Connection } from "#/api/members-service/members-service.types";
import { BrandButton } from "#/components/features/settings/brand-button";
import { ConnectSlackForm } from "#/components/features/settings/connections-settings/connect-slack-form";
import { ManageSlack } from "#/components/features/settings/connections-settings/manage-slack";
import { useConnections, useCurrentMember } from "#/hooks/query/use-members";
import { I18nKey } from "#/i18n/declaration";
import SlackIcon from "#/icons/slack.svg?react";
import { settingsListContainerClassName } from "#/utils/settings-list-classes";
import { cn } from "#/utils/utils";

const SLACK = "Slack";

const STATUS_KEYS = {
  connected: I18nKey.CONNECTIONS$CONNECTED,
  connecting: I18nKey.CONNECTIONS$CONNECTING,
  paused: I18nKey.CONNECTIONS$PAUSED,
  stopped: I18nKey.CONNECTIONS$STOPPED,
} as const;

const PROBLEM_KEYS = {
  agent_key: I18nKey.CONNECTIONS$STOPPED_KEY,
  app_token: I18nKey.CONNECTIONS$STOPPED_TOKEN,
  keyring: I18nKey.CONNECTIONS$STOPPED_HOST,
  queue: I18nKey.CONNECTIONS$STOPPED_HOST,
} as const;

const statusKey = (slack: Connection | undefined) => {
  if (!slack) return I18nKey.CONNECTIONS$NOT_CONNECTED;
  return slack.problem
    ? PROBLEM_KEYS[slack.problem]
    : STATUS_KEYS[slack.status];
};

/**
 * The chat apps where people can talk to OpenHands. A write member connects
 * one, decides who can use it, pauses it and disconnects it; read members see
 * what is connected. The Canvas host runs the bridges (bridges/).
 */
export function ConnectionsSettingsScreen() {
  const { t } = useTranslation("openhands");
  const { data: me } = useCurrentMember();
  const connections = useConnections();
  const [isOpen, setIsOpen] = React.useState(false);
  const canManage = me?.role === "write" && !me.is_agent;

  if (connections.isError) {
    return (
      <div className="flex items-center gap-3">
        <p role="alert" className="text-sm text-status-error">
          {connections.error.message}
        </p>
        <BrandButton
          type="button"
          variant="secondary"
          onClick={() => void connections.refetch()}
        >
          {t(I18nKey.BUTTON$RETRY)}
        </BrandButton>
      </div>
    );
  }
  if (!connections.data) return null;

  const { keyring_missing: noKeyring, slack_app_url: slackAppUrl } =
    connections.data;
  const slack = connections.data.connections.find(({ id }) => id === "slack");

  return (
    <div
      data-testid="connections-settings-screen"
      className="flex flex-col gap-6"
    >
      <div
        data-testid="connection-slack"
        className={cn(
          settingsListContainerClassName,
          "flex items-center gap-3 p-3",
        )}
      >
        <SlackIcon className="size-5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          <p>{SLACK}</p>
          <p data-testid="slack-status" className="text-muted">
            {t(statusKey(slack), { team: slack?.team })}
          </p>
        </div>
        {canManage && !isOpen ? (
          <BrandButton
            testId="open-slack"
            type="button"
            variant={slack ? "secondary" : "primary"}
            isDisabled={!slack && !!noKeyring}
            onClick={() => setIsOpen(true)}
          >
            {t(
              slack ? I18nKey.CONNECTIONS$MANAGE : I18nKey.CONNECTIONS$CONNECT,
            )}
          </BrandButton>
        ) : null}
      </div>

      {canManage && !slack && noKeyring ? (
        <p data-testid="no-keyring" className="text-sm text-muted">
          {t(I18nKey.CONNECTIONS$NO_KEYRING, { reason: noKeyring })}
        </p>
      ) : null}

      {canManage && isOpen && slack ? (
        // A new team or list of people starts the form over.
        <ManageSlack
          key={JSON.stringify(slack.people)}
          connection={slack}
          onDisconnected={() => setIsOpen(false)}
        />
      ) : null}
      {canManage && isOpen && !slack ? (
        <ConnectSlackForm
          slackAppUrl={slackAppUrl ?? ""}
          onCancel={() => setIsOpen(false)}
        />
      ) : null}

      {isOpen ? null : (
        <p className="text-sm text-muted">{t(I18nKey.CONNECTIONS$LATER)}</p>
      )}
    </div>
  );
}

export default ConnectionsSettingsScreen;
