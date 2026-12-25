'use client';

import type { McpConnection, McpScope } from '@smart-light/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  McpConnectionsList,
  Skeleton,
} from '@smart-light/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { api } from '@/lib/api';

const SCOPE_KEYS: Record<McpScope, string> = {
  'lighting:read': 'lighting',
  'alerts:read': 'alerts',
  'reports:read': 'reports',
  'workorders:read': 'workorders',
  'inventory:read': 'inventory',
};

/** AI assistants connected to this account (read-only), each disconnectable. */
export function McpConnectionsCard() {
  const t = useTranslations('AiConnections');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const connections = useQuery({
    queryKey: ['mcp-connections'],
    queryFn: () => api.request<McpConnection[]>('/v1/auth/mcp-connections'),
  });
  const formatDate = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Card className="mt-6">
      <CardHeader>
        <div>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        {connections.data ? (
          <McpConnectionsList
            connections={connections.data.map((connection) => ({
              ...connection,
              permissions: connection.scopes.map((scope) =>
                t(`scopes.${SCOPE_KEYS[scope]}` as 'scopes.lighting'),
              ),
            }))}
            formatDate={formatDate}
            onDisconnect={async (id) => {
              try {
                await api.request(`/v1/auth/mcp-connections/${id}/revoke`, { method: 'POST' });
                return true;
              } catch {
                return false;
              } finally {
                void queryClient.invalidateQueries({ queryKey: ['mcp-connections'] });
              }
            }}
            labels={{
              intro: t('intro'),
              none: t('none'),
              unnamed: t('unnamed'),
              unverified: t('unverified'),
              readOnly: t('readOnly'),
              since: (date) => t('since', { date }),
              until: (date) => t('until', { date }),
              disconnect: t('disconnect'),
              confirm: t('confirm'),
              cancel: t('cancel'),
              disconnected: t('disconnected'),
              failed: t('failed'),
            }}
          />
        ) : connections.isError ? (
          <p className="text-sm text-muted-foreground">{t('failedToLoad')}</p>
        ) : (
          <Skeleton className="h-24" />
        )}
      </CardContent>
    </Card>
  );
}
