import React from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Trash2 } from "lucide-react";
import type {
  AgentKey,
  Member,
  MemberRole,
} from "#/api/members-service/members-service.types";
import { BrandButton } from "#/components/features/settings/brand-button";
import { SettingsInput } from "#/components/features/settings/settings-input";
import { useCreateAgentKey } from "#/hooks/mutation/use-members-mutations";
import { I18nKey } from "#/i18n/declaration";
import { Typography } from "#/ui/typography";
import { formControlFieldClassName } from "#/utils/form-control-classes";
import { formatDate } from "#/utils/format-relative-time";
import {
  settingsListContainerClassName,
  settingsListIconActionButtonClassName,
  settingsListTableCellClassName,
  settingsListTableRowClassName,
} from "#/utils/settings-list-classes";
import { cn } from "#/utils/utils";
import { MEMBER_ROLES, ROLE_LABEL_KEYS } from "./member-list-item";

/** The new key's secret: the host keeps only its digest, so this is the one time. */
function NewKey({
  name,
  secret,
  onDone,
}: {
  name: string;
  secret: string;
  onDone: () => void;
}) {
  const { t } = useTranslation("openhands");
  const field = React.useRef<HTMLInputElement>(null);
  const [copyState, setCopyState] = React.useState<
    "idle" | "copied" | "failed"
  >("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopyState("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopyState("failed");
    }
  };

  return (
    <div data-testid="agent-key-new" className="flex flex-col gap-2">
      <p className="text-sm text-content-2">
        {t(I18nKey.KEYS$READY, { name })}
      </p>
      <div className="flex items-center gap-2">
        <input
          ref={field}
          data-testid="agent-key-secret"
          readOnly
          value={secret}
          aria-label={t(I18nKey.KEYS$READY, { name })}
          onFocus={(event) => event.currentTarget.select()}
          className={cn(formControlFieldClassName, "min-w-0 flex-1 font-mono")}
        />
        <BrandButton
          testId="agent-key-copy"
          type="button"
          variant="secondary"
          onClick={copy}
          startContent={
            copyState === "copied" ? (
              <Check aria-hidden className="size-4" />
            ) : (
              <Copy aria-hidden className="size-4" />
            )
          }
        >
          {copyState === "copied"
            ? t(I18nKey.MEMBERS$COPIED)
            : t(I18nKey.KEYS$COPY)}
        </BrandButton>
      </div>
      <p className="text-xs text-muted">
        {copyState === "failed"
          ? t(I18nKey.MEMBERS$COPY_FAILED)
          : t(I18nKey.KEYS$SHOWN_ONCE)}
      </p>
      <div>
        <BrandButton
          testId="agent-key-done"
          type="button"
          variant="primary"
          onClick={onDone}
        >
          {t(I18nKey.MEMBERS$DONE)}
        </BrandButton>
      </div>
    </div>
  );
}

interface AgentKeysProps {
  keys: AgentKey[] | undefined;
  members: Member[] | undefined;
  onRevoke: (key: AgentKey) => void;
}

/**
 * Agent keys: people sign in, agents use keys. A write member names a key,
 * gives it read or write access and hands it to an agent, which uses it on
 * the API or turns it into a browser session (POST /auth/key-session). No
 * ownership: every write member sees and may revoke every key.
 */
export function AgentKeys({ keys, members, onRevoke }: AgentKeysProps) {
  const { t, i18n } = useTranslation("openhands");
  const [name, setName] = React.useState("");
  const [role, setRole] = React.useState<MemberRole>("read");
  const [created, setCreated] = React.useState<{
    name: string;
    secret: string;
  } | null>(null);
  const createKey = useCreateAgentKey();

  const create = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || createKey.isPending) return;
    createKey.mutate(
      { name: trimmed, role },
      {
        onSuccess: (answer) => {
          setCreated({ name: answer.key.name, secret: answer.secret });
          setName("");
          setRole("read");
        },
      },
    );
  };

  const madeBy = (id: string) =>
    members?.find((member) => member.id === id)?.display_name ?? id;

  return (
    <section data-testid="agent-keys" className="flex flex-col gap-3">
      <Typography.H3>{t(I18nKey.KEYS$TITLE)}</Typography.H3>
      <p data-testid="agent-keys-tagline" className="text-sm text-muted">
        {t(I18nKey.KEYS$TAGLINE)}
      </p>

      {created ? (
        <NewKey
          name={created.name}
          secret={created.secret}
          onDone={() => setCreated(null)}
        />
      ) : (
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <SettingsInput
            testId="agent-key-name"
            label={t(I18nKey.KEYS$NAME)}
            type="text"
            value={name}
            onChange={setName}
            className="w-64"
          />
          <label className="flex flex-col gap-1.5 text-sm text-foreground">
            {t(I18nKey.MEMBERS$INVITE_ROLE)}
            <select
              data-testid="agent-key-role"
              className={cn(formControlFieldClassName, "w-28")}
              value={role}
              onChange={(event) => setRole(event.target.value as MemberRole)}
            >
              {MEMBER_ROLES.map((option) => (
                <option key={option} value={option}>
                  {t(ROLE_LABEL_KEYS[option])}
                </option>
              ))}
            </select>
          </label>
          <BrandButton
            testId="agent-key-create"
            type="submit"
            variant="primary"
            isDisabled={!name.trim() || createKey.isPending}
          >
            {t(I18nKey.KEYS$CREATE)}
          </BrandButton>
        </form>
      )}

      {createKey.isError ? (
        <p role="alert" className="text-sm text-status-error">
          {createKey.error instanceof Error
            ? createKey.error.message
            : t(I18nKey.STATUS$ERROR)}
        </p>
      ) : null}

      {keys?.length === 0 ? (
        <p data-testid="agent-keys-empty" className="text-sm text-muted">
          {t(I18nKey.KEYS$EMPTY)}
        </p>
      ) : null}
      {keys && keys.length > 0 ? (
        <div className={settingsListContainerClassName}>
          <table className="w-full min-w-full table-fixed">
            <tbody>
              {keys.map((key) => (
                <tr
                  key={key.id}
                  data-testid="agent-key-item"
                  data-key-id={key.id}
                  className={settingsListTableRowClassName}
                >
                  <td className={settingsListTableCellClassName}>
                    <span className="truncate text-content-2" title={key.name}>
                      {key.name}
                    </span>
                  </td>
                  <td className={settingsListTableCellClassName}>
                    <span className="text-content-2">
                      {t(ROLE_LABEL_KEYS[key.role])}
                    </span>
                  </td>
                  <td className={settingsListTableCellClassName}>
                    <span className="truncate text-muted">
                      {madeBy(key.created_by)}
                    </span>
                  </td>
                  <td className={settingsListTableCellClassName}>
                    <span className="text-muted">
                      {key.last_used_at
                        ? t(I18nKey.KEYS$LAST_USED, {
                            when: formatDate(key.last_used_at, i18n.language),
                          })
                        : t(I18nKey.KEYS$NEVER_USED)}
                    </span>
                  </td>
                  <td className={settingsListTableCellClassName}>
                    <div className="flex justify-end">
                      <button
                        data-testid="agent-key-revoke"
                        type="button"
                        onClick={() => onRevoke(key)}
                        aria-label={t(I18nKey.KEYS$REVOKE_LABEL, {
                          name: key.name,
                        })}
                        title={t(I18nKey.MEMBERS$REVOKE)}
                        className={settingsListIconActionButtonClassName}
                      >
                        <Trash2
                          aria-hidden
                          className="size-4"
                          strokeWidth={2}
                        />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
