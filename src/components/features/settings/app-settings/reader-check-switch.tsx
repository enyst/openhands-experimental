import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { membersService } from "#/api/members-service/members-service.api";
import { SettingsSwitch } from "#/components/features/settings/settings-switch";
import { MEMBERS_QUERY_KEYS } from "#/hooks/query/query-keys";
import { useCurrentMember } from "#/hooks/query/use-members";
import { I18nKey } from "#/i18n/declaration";

export function ReaderCheckSwitch() {
  const { data: member } = useCurrentMember();
  if (member?.role !== "write" || member.is_agent) return null;
  return <WriterReaderCheck />;
}

function WriterReaderCheck() {
  const { t } = useTranslation("openhands");
  const client = useQueryClient();
  const queryKey = MEMBERS_QUERY_KEYS.readerCheck;
  const status = useQuery({
    queryKey,
    queryFn: membersService.getReaderCheck,
    retry: false,
    meta: { disableToast: true },
    refetchInterval: 30000,
  });
  const change = useMutation({
    mutationFn: membersService.setReaderCheck,
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onSettled: () =>
      client.invalidateQueries({ queryKey: MEMBERS_QUERY_KEYS.all }),
  });
  // Older hosts do not offer this setting.
  if (!status.data || status.isError) return null;
  const { configured, active } = status.data;
  let label = I18nKey.SETTINGS$READER_CHECK_MISSING;
  if (configured)
    label = active
      ? I18nKey.SETTINGS$READER_CHECK_ACTIVE
      : I18nKey.SETTINGS$READER_CHECK_OFF;

  return (
    <section className="space-y-1">
      <SettingsSwitch
        testId="reader-check-switch"
        isToggled={active}
        isDisabled={!configured || change.isPending || status.isFetching}
        onToggle={(enabled) => change.mutate(enabled)}
      >
        {t(I18nKey.SETTINGS$READER_CHECK)}
      </SettingsSwitch>
      <p role="status" className="text-sm">
        {t(label)}
      </p>
      <p className="text-sm leading-5 text-tertiary-light">
        {t(I18nKey.SETTINGS$READER_CHECK_NOTICE)}
      </p>
    </section>
  );
}
