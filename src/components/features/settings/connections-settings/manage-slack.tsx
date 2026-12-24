import React from "react";
import { useTranslation } from "react-i18next";
import type { Connection } from "#/api/members-service/members-service.types";
import { BrandButton } from "#/components/features/settings/brand-button";
import { ConfirmationModal } from "#/components/shared/modals/confirmation-modal";
import {
  useDisconnectSlack,
  useUpdateSlack,
} from "#/hooks/mutation/use-members-mutations";
import { I18nKey } from "#/i18n/declaration";
import { toPeopleRequest, toWho, WhoCanUseIt } from "./who-can-use-it";

export function ManageSlack({
  connection,
  onDisconnected,
}: {
  connection: Connection;
  onDisconnected: () => void;
}) {
  const { t } = useTranslation("openhands");
  const { people = [], status } = connection;
  const [who, setWho] = React.useState(() => toWho(people));
  const [isLeaving, setIsLeaving] = React.useState(false);
  const update = useUpdateSlack();
  const disconnect = useDisconnectSlack();
  const wanted = toPeopleRequest(who, people);
  const allowed = people === "everyone" ? people : people.map(({ id }) => id);
  const isUnchanged = JSON.stringify(wanted) === JSON.stringify(allowed);
  const isPaused = status === "paused";

  return (
    <div data-testid="manage-slack" className="flex max-w-lg flex-col gap-6">
      {status === "stopped" ? null : (
        <>
          <p className="text-sm text-muted">{t(I18nKey.CONNECTIONS$HOW)}</p>
          <WhoCanUseIt value={who} onChange={setWho} />
        </>
      )}
      <div className="flex flex-wrap gap-3">
        {status === "stopped" ? null : (
          <>
            <BrandButton
              testId="save-people"
              type="button"
              variant="primary"
              isDisabled={!wanted.length || isUnchanged || update.isPending}
              onClick={() => update.mutate({ people: wanted })}
            >
              {t(I18nKey.BUTTON$SAVE)}
            </BrandButton>
            <BrandButton
              testId="pause-slack"
              type="button"
              variant="secondary"
              isDisabled={update.isPending}
              onClick={() => update.mutate({ paused: !isPaused })}
            >
              {t(
                isPaused
                  ? I18nKey.CONNECTIONS$RESUME
                  : I18nKey.CONNECTIONS$PAUSE,
              )}
            </BrandButton>
          </>
        )}
        <BrandButton
          testId="disconnect-slack"
          type="button"
          variant="secondary"
          onClick={() => setIsLeaving(true)}
        >
          {t(I18nKey.BUTTON$DISCONNECT)}
        </BrandButton>
      </div>
      {isLeaving ? (
        <ConfirmationModal
          text={t(I18nKey.CONNECTIONS$CONFIRM_DISCONNECT)}
          confirmText={t(I18nKey.BUTTON$DISCONNECT)}
          isConfirming={disconnect.isPending}
          onConfirm={() =>
            disconnect.mutate(undefined, {
              onSuccess: onDisconnected,
              onSettled: () => setIsLeaving(false),
            })
          }
          onCancel={() => setIsLeaving(false)}
        />
      ) : null}
    </div>
  );
}
