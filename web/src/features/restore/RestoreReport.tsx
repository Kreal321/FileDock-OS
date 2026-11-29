import { DataTable } from '../../components/DataTable.tsx';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client.ts';
import { Panel } from '../../components/Panel.tsx';
import { Notice } from '../../components/Notice.tsx';
import { Button } from '../../components/Button.tsx';
import { useState } from 'react';
import { PoolMappingDialog } from './PoolMappingDialog.tsx';
import { useResourceAction } from '../resources/useResourceAction.ts';
export function RestoreReport({ canMutate = true }: { canMutate?: boolean }) {
  const [pool, setPool] = useState<{ id: string; name: string } | null>(null);
  const action = useResourceAction(canMutate, canMutate, ['restore-report']);
  const q = useQuery({
    queryKey: ['restore-report'],
    queryFn: () =>
      api
        .get<{
          restoreOperationId: string;
          snapshotTakenAt: string;
          folders?: { folderId: string; name: string; outcome: string; detail: string }[];
          items?: { kind: string; id: string; name: string; status: string; detail: string }[];
        }>('/restore/report')
        .then((report) => report ?? null),
    refetchInterval: (query) => (query.state.data ? 5000 : false),
  });
  if (q.isError)
    return (
      <Notice tone="danger" role="alert">
        Restore report unavailable. <Button onClick={() => void q.refetch()}>Retry</Button>
      </Notice>
    );
  if (!q.data) return null;
  return (
    <Panel className="stack">
      <h2>Restore report</h2>
      <Notice>
        Recovered snapshot: {q.data.snapshotTakenAt}. Later changes are lost. Review every missing
        folder and pending component.
      </Notice>
      {q.data.folders
        ?.filter((f) => f.outcome === 'LOST' || f.outcome === 'TO_REBUILD')
        .map((f) => (
          <Notice tone="danger" key={`loss:${f.folderId}`}>
            {f.name}: {f.outcome}. {f.detail}
          </Notice>
        ))}
      {q.data.folders?.length ? (
        <DataTable label="Recovered folders" headers={['Folder', 'Outcome', 'Detail']}>
          {q.data.folders.map((f) => (
            <tr key={f.folderId}>
              <td>{f.name}</td>
              <td>{f.outcome}</td>
              <td>{f.detail}</td>
            </tr>
          ))}
        </DataTable>
      ) : null}
      {q.data.items?.length ? (
        <DataTable label="Recovered components" headers={['Kind', 'Name', 'Status', 'Detail']}>
          {q.data.items.map((i) => (
            <tr key={`${i.kind}:${i.id}`}>
              <td>{i.kind}</td>
              <td>{i.name || i.id}</td>
              <td>
                {i.status}
                {i.kind === 'Pool' && i.status === 'PoolUnmapped' && (
                  <Button
                    disabled={!canMutate}
                    onClick={() => setPool(i)}
                    aria-label={`Assign disks to ${i.name || i.id}`}
                  >
                    Assign disks
                  </Button>
                )}
              </td>
              <td>{i.detail}</td>
            </tr>
          ))}
        </DataTable>
      ) : null}
      <a href={`#/settings/operations/${encodeURIComponent(q.data.restoreOperationId)}`}>
        View restore operation
      </a>
      {action.error && (
        <Notice tone="danger" role="alert">
          {action.error}
        </Notice>
      )}
      <Button
        disabled={action.disabled}
        busy={action.busy}
        onClick={() => void action.act(() => api.post('/restore/report/dismiss'))}
      >
        Dismiss this report
      </Button>
      {pool && (
        <PoolMappingDialog
          pool={pool}
          restoreOperationId={q.data.restoreOperationId}
          canMutate={canMutate}
          onClose={() => setPool(null)}
        />
      )}
    </Panel>
  );
}
