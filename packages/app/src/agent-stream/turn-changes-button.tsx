import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { FileDiff } from "lucide-react-native";
import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { DiffViewer } from "@/components/diff-viewer";
import type { DiffLine } from "@/utils/tool-call-parsers";

const payload = z.union([
  z.object({ diff: z.string(), truncated: z.boolean() }),
  z.object({
    changes: z.array(
      z.object({
        path: z.string(),
        before: z.string().nullable(),
        after: z.string().nullable(),
        patch: z.string().nullable(),
      }),
    ),
  }),
]);

function patchLines(text: string): DiffLine[] {
  return text.split("\n").map((content) => {
    if (/^(diff --git |index |@@|--- |\+\+\+ )/.test(content)) return { type: "header", content };
    if (content.startsWith("+")) return { type: "add", content };
    if (content.startsWith("-")) return { type: "remove", content };
    return { type: "context", content };
  });
}

function ChangesSheet({ data, close }: { data: JsonValue; close: () => void }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const { lines: diffLines, truncated } = useMemo(() => {
    const result = payload.safeParse(data);
    if (!result.success) return { lines: [], truncated: false };
    if ("diff" in result.data)
      return { lines: patchLines(result.data.diff), truncated: result.data.truncated };
    const lines: DiffLine[] = [];
    for (const edit of result.data.changes) {
      lines.push({ type: "header", content: edit.path });
      const patch =
        edit.patch ??
        (edit.before !== null && edit.after !== null
          ? createTwoFilesPatch(
              edit.path,
              edit.path,
              edit.before,
              edit.after,
              undefined,
              undefined,
              { context: 3, timeout: 100 },
            )
          : undefined);
      if (patch) {
        for (const line of patchLines(patch)) lines.push(line);
      } else {
        if (edit.before !== null) {
          lines.push({ type: "header", content: t("message.turnFooter.beforeChange") });
          for (const content of edit.before.split("\n")) lines.push({ type: "context", content });
        }
        if (edit.after !== null) {
          lines.push({ type: "header", content: t("message.turnFooter.afterChange") });
          for (const content of edit.after.split("\n")) lines.push({ type: "context", content });
        }
        if (edit.before === null && edit.after === null)
          lines.push({ type: "context", content: t("message.turnFooter.pathOnly") });
      }
    }
    return { lines, truncated: false };
  }, [data, t]);
  const header = useMemo(() => ({ title: t("message.turnFooter.changes") }), [t]);
  const previousPage = useCallback(() => setPage((value) => value - 1), []);
  const nextPage = useCallback(() => setPage((value) => value + 1), []);
  const pageSize = 120;
  const pageCount = Math.ceil(diffLines.length / pageSize);
  return (
    <AdaptiveModalSheet visible onClose={close} header={header} desktopMaxWidth={880}>
      {truncated && <Text style={styles.note}>{t("message.turnFooter.partialDiff")}</Text>}
      <DiffViewer
        diffLines={diffLines.slice(page * pageSize, (page + 1) * pageSize)}
        maxHeight={420}
      />
      {pageCount > 1 && (
        <View style={styles.pager}>
          <Button size="xs" variant="ghost" disabled={!page} onPress={previousPage}>
            {t("message.turnFooter.previousPage")}
          </Button>
          <Text style={styles.note}>
            {page + 1} / {pageCount}
          </Text>
          <Button size="xs" variant="ghost" disabled={page + 1 >= pageCount} onPress={nextPage}>
            {t("message.turnFooter.nextPage")}
          </Button>
        </View>
      )}
    </AdaptiveModalSheet>
  );
}

export function TurnChangesButton({ data }: { data: JsonValue }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  return (
    <View style={styles.action}>
      <Button variant="ghost" size="xs" leftIcon={FileDiff} onPress={show}>
        {t("message.turnFooter.changes")}
      </Button>
      {open && <ChangesSheet data={data} close={close} />}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  action: { alignSelf: "flex-start" },
  note: { color: theme.colors.foregroundMuted, padding: theme.spacing[2] },
  pager: { flexDirection: "row", alignItems: "center", justifyContent: "center" },
}));
