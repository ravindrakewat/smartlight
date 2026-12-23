'use client';

import { Bot } from 'lucide-react';
import { useState } from 'react';
import { Badge } from './Badge';
import { Button } from './Button';
import { Alert } from './Feedback';

export interface McpConnectionRow {
  id: string;
  /** Name the assistant gave itself: unverified. */
  clientName: string | null;
  /** Already translated permission names. */
  permissions: string[];
  createdAt: string;
  expiresAt: string;
}

export interface McpConnectionsLabels {
  intro: string;
  none: string;
  unnamed: string;
  unverified: string;
  readOnly: string;
  since: (date: string) => string;
  until: (date: string) => string;
  disconnect: string;
  confirm: string;
  cancel: string;
  disconnected: string;
  failed: string;
}

/**
 * AI assistants connected to the person's account (read-only MCP access), each
 * with its own disconnect button. The app supplies translations and the API call.
 */
export function McpConnectionsList({
  connections,
  labels,
  formatDate,
  onDisconnect,
}: {
  connections: McpConnectionRow[];
  labels: McpConnectionsLabels;
  formatDate: (iso: string) => string;
  /** Resolves to true when the connection was ended. */
  onDisconnect: (id: string) => Promise<boolean>;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">{labels.intro}</p>
      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
      <ul className="divide-y divide-border rounded-md border border-border">
        {connections.length === 0 ? (
          <li className="p-3 text-sm text-muted-foreground">{labels.none}</li>
        ) : (
          connections.map((connection) => (
            <li key={connection.id} className="grid gap-2 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <span aria-hidden="true" className="text-muted-foreground [&_svg]:size-5">
                  <Bot />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {connection.clientName ?? labels.unnamed}{' '}
                    <span className="font-normal text-muted-foreground">({labels.unverified})</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {labels.since(formatDate(connection.createdAt))} ·{' '}
                    {labels.until(formatDate(connection.expiresAt))}
                  </span>
                </span>
                <Badge tone="info">{labels.readOnly}</Badge>
              </div>
              {connection.permissions.length > 0 ? (
                <ul className="grid gap-0.5 pl-8 text-xs text-muted-foreground">
                  {connection.permissions.map((permission) => (
                    <li key={permission}>{permission}</li>
                  ))}
                </ul>
              ) : null}
              <div className="flex flex-wrap gap-2 pl-8">
                {confirming === connection.id ? (
                  <>
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void onDisconnect(connection.id).then((ok) => {
                          setBusy(false);
                          setConfirming(null);
                          setMessage(
                            ok
                              ? { tone: 'success', text: labels.disconnected }
                              : { tone: 'danger', text: labels.failed },
                          );
                        });
                      }}
                    >
                      {labels.confirm}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setConfirming(null)}
                    >
                      {labels.cancel}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setMessage(null);
                      setConfirming(connection.id);
                    }}
                  >
                    {labels.disconnect}
                  </Button>
                )}
              </div>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
