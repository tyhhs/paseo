import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { executionMember, type TeamMember } from "@getpaseo/protocol/workspace-team";
import { Forward } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { Pressable, Text } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { v4 as uuid } from "uuid";
import { teamMentionCandidates } from "@/composer/team-mentions";
import { useToast } from "@/contexts/toast-api-context";
import {
  useWorkspaceTeam,
  type WorkspaceTeamContextValue,
} from "@/screens/workspace/workspace-team-context";
import { ICON_SIZE } from "@/styles/theme";
import { AdaptiveModalSheet } from "./adaptive-modal-sheet";
import { FormTextInput } from "./ui/form-field";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const ThemedForward = withUnistyles(Forward, (theme) => ({ color: theme.colors.foregroundMuted }));
const ForwardContext = createContext<((text: string) => void) | null>(null);

function canForward(context: WorkspaceTeamContextValue | null, recipients: TeamMember[]) {
  const team = context?.team;
  return (
    context?.supportsGroups &&
    team?.captainId &&
    (team.status ?? "active") === "active" &&
    recipients.length > 0
  );
}

export function TeamMessageForwardProvider({
  serverId,
  agentId,
  children,
}: {
  serverId: string;
  agentId: string;
  children: ReactNode;
}) {
  const context = useWorkspaceTeam();
  const team = context?.team;
  const sender = team?.members.find((member) => {
    const execution = executionMember(member);
    return !member.removing && execution.serverId === serverId && execution.agentId === agentId;
  });
  const recipients = sender && team ? teamMentionCandidates(team.members, sender.id) : [];
  const enabled = canForward(context, recipients);
  const scope = JSON.stringify([
    context?.ownerServerId,
    context?.workspaceId,
    team?.sessionId,
    sender?.id,
    serverId,
    agentId,
  ]);
  const [draft, setDraft] = useState<{ text: string; scope: string } | null>(null);
  const open = useCallback((text: string) => setDraft({ text, scope }), [scope]);
  const close = useCallback(() => setDraft(null), []);
  return (
    <ForwardContext.Provider value={enabled ? open : null}>
      {children}
      {draft && draft.scope === scope && enabled && context && sender ? (
        <ForwardRecipientSheet
          text={draft.text}
          recipients={recipients}
          senderId={sender.id}
          execute={context.execute}
          onClose={close}
        />
      ) : null}
    </ForwardContext.Provider>
  );
}

function ForwardRecipientSheet({
  text,
  recipients,
  senderId,
  execute,
  onClose,
}: {
  text: string;
  recipients: TeamMember[];
  senderId: string;
  execute: WorkspaceTeamContextValue["execute"];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const attempts = useRef(new Map<string, string>());
  const busy = useRef(false);
  const [pending, setPending] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const prompt = note.trim()
    ? [text, t("message.forward.noteHeading") + "\n" + note].join("\n\n")
    : text;
  const invalidOriginal = !text.trim() || text.length > 40_000;
  const tooLong = prompt.length > 40_000;
  const invalid = invalidOriginal || tooLong;
  const forward = useCallback(
    async (member: TeamMember) => {
      if (busy.current || invalid) return;
      busy.current = true;
      setPending(member.id);
      try {
        const attemptKey = JSON.stringify([member.id, prompt]);
        const groupId = attempts.current.get(attemptKey) ?? uuid();
        attempts.current.set(attemptKey, groupId);
        const result = await execute({
          kind: "start_group",
          groupId,
          mode: "addressed",
          senderId,
          memberIds: [member.id],
          memberPrompts: { [member.id]: prompt },
          prompt,
        });
        if (!result.groups?.some((group) => group.id === groupId)) {
          throw new Error(t("workspace.team.group.unconfirmed"));
        }
        toast.show(t("message.forward.sent", { alias: member.alias }), { variant: "success" });
        onClose();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        busy.current = false;
        setPending(null);
      }
    },
    [execute, invalid, onClose, prompt, senderId, t, toast],
  );
  const header = useMemo(() => ({ title: t("message.forward.title") }), [t]);
  const close = useCallback(() => {
    if (!busy.current) onClose();
  }, [onClose]);
  return (
    <AdaptiveModalSheet visible header={header} onClose={close} desktopMaxWidth={420}>
      <Text numberOfLines={3} style={styles.preview}>
        {invalidOriginal ? t("message.forward.invalid") : text}
      </Text>
      <FormTextInput
        accessibilityLabel={t("message.forward.notePlaceholder")}
        placeholder={t("message.forward.notePlaceholder")}
        onChangeText={setNote}
        initialValue={note}
        editable={pending === null && !invalidOriginal}
        multiline
        numberOfLines={2}
        textAlignVertical="top"
        style={styles.note}
      />
      {tooLong && !invalidOriginal && (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {t("message.forward.tooLong")}
        </Text>
      )}
      {recipients.map((member) => (
        <RecipientButton
          key={member.id}
          member={member}
          forward={forward}
          disabled={pending !== null || invalid}
          loading={pending === member.id}
        />
      ))}
    </AdaptiveModalSheet>
  );
}

function RecipientButton({
  member,
  forward,
  disabled,
  loading,
}: {
  member: TeamMember;
  forward: (member: TeamMember) => Promise<void>;
  disabled: boolean;
  loading: boolean;
}) {
  const onPress = useCallback(() => void forward(member), [forward, member]);
  return (
    <Button
      variant="ghost"
      style={styles.recipient}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
    >
      {`@${member.alias}`}
    </Button>
  );
}

export function TeamMessageForwardButton({ getContent }: { getContent: () => string }) {
  const open = useContext(ForwardContext);
  const { t } = useTranslation();
  const handlePress = useCallback(() => open?.(getContent()), [open, getContent]);
  if (!open) return null;
  const label = t("message.forward.title");
  return (
    <Tooltip delayDuration={250} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild>
        <Pressable
          onPress={handlePress}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={styles.trigger}
        >
          <ThemedForward size={ICON_SIZE.sm} />
        </Pressable>
      </TooltipTrigger>
      <TooltipContent side="top">
        <Text style={styles.tooltipText}>{label}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

const styles = StyleSheet.create((theme) => ({
  trigger: { padding: theme.spacing[1] },
  preview: { color: theme.colors.foregroundMuted, marginBottom: theme.spacing[2] },
  note: { minHeight: 56, marginBottom: theme.spacing[2] },
  error: { color: theme.colors.destructive, marginBottom: theme.spacing[2] },
  recipient: { justifyContent: "flex-start" },
  tooltipText: { color: theme.colors.foreground },
}));
