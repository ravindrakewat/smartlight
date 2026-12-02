import {
  ApiClientError,
  COMPLAINT_CATEGORIES,
  type PoleDto,
  type WorkOrderDetailDto,
} from '@smart-light/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Panel, PillGroup } from '../../../src/components/control';
import { Icon, SearchField } from '../../../src/components/kit';
import { AppButton, Message, styles as ui } from '../../../src/components/ui';
import { useI18n } from '../../../src/i18n';
import { api } from '../../../src/lib/api';
import { usePoleSearch } from '../../../src/lib/control-queries';
import { colors, MIN_TOUCH, radius, spacing } from '../../../src/theme';

const PRIORITIES = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW'] as const;
type Priority = (typeof PRIORITIES)[number];
type Fault = (typeof COMPLAINT_CATEGORIES)[number];

/** Raise a repair job on a pole: what is wrong and how urgent. */
export default function NewJobScreen() {
  const { messages, format } = useI18n();
  const m = messages.control.newJob;
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ poleCode?: string }>();
  const [search, setSearch] = useState(params.poleCode ?? '');
  const [pole, setPole] = useState<Pick<PoleDto, 'code' | 'address'> | null>(null);
  const [fault, setFault] = useState<Fault>('LIGHT_OFF');
  const [priority, setPriority] = useState<Priority>('NORMAL');
  const [description, setDescription] = useState('');
  const poles = usePoleSearch(pole ? '' : search);

  // Opened from a pole: the pole is already known.
  useEffect(() => {
    if (params.poleCode) setPole({ code: params.poleCode, address: null });
  }, [params.poleCode]);

  const create = useMutation({
    mutationFn: () =>
      api.request<WorkOrderDetailDto>('/v1/work-orders', {
        method: 'POST',
        body: {
          poleCode: pole?.code ?? '',
          faultType: fault,
          priority,
          ...(description.trim() ? { description: description.trim() } : {}),
        },
      }),
    onSuccess: (job) => {
      void queryClient.invalidateQueries({ queryKey: ['control'] });
      router.replace({ pathname: '/job/[id]', params: { id: job.id } });
    },
  });

  const code = create.error instanceof ApiClientError ? create.error.code : null;
  const error =
    code === 'WORK_ORDER_EXISTS'
      ? m.exists
      : code === 'INVALID_POLE_CODE' || code === 'NOT_FOUND'
        ? m.invalidPole
        : create.error instanceof ApiClientError && code !== 'NETWORK_ERROR'
          ? create.error.message
          : create.error
            ? messages.common.error
            : null;

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Panel title={m.pole}>
        {pole ? (
          <View style={styles.chosen}>
            <Icon name="location" size={22} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.muted}>{m.chosen}</Text>
              <Text style={styles.code}>{pole.code}</Text>
              {pole.address ? <Text style={styles.muted}>{pole.address}</Text> : null}
            </View>
            <AppButton label={m.change} variant="ghost" onPress={() => setPole(null)} />
          </View>
        ) : (
          <>
            <Text style={styles.muted}>{m.poleHint}</Text>
            <View style={styles.searchBox}>
              <SearchField value={search} onChangeText={setSearch} placeholder={m.poleSearch} />
            </View>
            {(poles.data?.items ?? []).slice(0, 8).map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                onPress={() => setPole(item)}
                style={({ pressed }) => [styles.poleRow, pressed && { opacity: 0.8 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.code}>{item.code}</Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    {[item.address, item.zone?.name].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Icon name="add-circle-outline" size={22} color={colors.primary} />
              </Pressable>
            ))}
            {poles.data && poles.data.items.length === 0 ? (
              <Text style={styles.muted}>{m.noPoles}</Text>
            ) : null}
          </>
        )}
      </Panel>

      <Panel title={m.fault}>
        <PillGroup<Fault>
          label={m.fault}
          value={fault}
          onChange={setFault}
          options={COMPLAINT_CATEGORIES.map((value) => ({
            value,
            label: messages.control.complaints.category[value],
          }))}
        />
      </Panel>

      <Panel title={m.priority}>
        <PillGroup<Priority>
          label={m.priority}
          value={priority}
          onChange={setPriority}
          options={PRIORITIES.map((value) => ({ value, label: messages.priority[value] }))}
        />
      </Panel>

      <Panel title={m.description}>
        <TextInput
          accessibilityLabel={m.description}
          value={description}
          onChangeText={setDescription}
          maxLength={1000}
          multiline
          style={[ui.input, styles.textarea]}
        />
      </Panel>

      {error ? <Message text={error} /> : null}
      {create.isSuccess ? (
        <Message tone="success" text={format(m.created, { number: create.data.number })} />
      ) : null}
      <AppButton
        label={m.submit}
        loading={create.isPending}
        disabled={!pole}
        icon={<Icon name="checkmark" size={20} color={colors.onPrimary} />}
        onPress={() => create.mutate()}
        style={styles.big}
      />
      {!pole ? <Text style={[styles.muted, { textAlign: 'center' }]}>{m.choosePole}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  muted: { fontSize: 14, color: colors.muted },
  code: { fontSize: 16, fontWeight: '800', color: colors.foreground, fontFamily: 'monospace' },
  chosen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySubtle,
  },
  searchBox: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill },
  poleRow: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  textarea: { minHeight: 96, textAlignVertical: 'top', paddingVertical: spacing.sm },
  big: { minHeight: 56, borderRadius: radius.lg },
});
