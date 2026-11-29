import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Button } from '../../components/Button.tsx';
import { Field } from '../../components/Field.tsx';
import { Notice } from '../../components/Notice.tsx';
import { useResourceAction } from '../resources/useResourceAction.ts';
type Disk = {
  serial: string;
  devicePath: string;
  sizeBytes?: string;
  isSystemDisk?: boolean;
  isBlank?: boolean;
  poolId?: string;
  existingFilesystem?: string;
};
export function PoolMappingDialog({
  pool,
  restoreOperationId,
  canMutate,
  onClose,
}: {
  pool: { id: string; name: string };
  restoreOperationId: string;
  canMutate: boolean;
  onClose: () => void;
}) {
  const [method, setMethod] = useState('recreate');
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const disks = useQuery({
    queryKey: ['disks', 'restore'],
    queryFn: () => api.get<{ items: Disk[] }>('/disks'),
  });
  const action = useResourceAction(canMutate, canMutate, [
    'restore-report',
    'pools',
    'disks',
    'operations',
  ]);
  const eligible = (disks.data?.items ?? []).filter(
    (d) =>
      d.serial &&
      !d.isSystemDisk &&
      !d.poolId &&
      (method === 'adopt' ? d.existingFilesystem === 'ext4' : d.isBlank),
  );
  const valid =
    selected.length > 0 &&
    selected.every((s) => eligible.some((d) => d.serial === s)) &&
    (method === 'adopt'
      ? selected.length === 1 && acknowledged
      : confirmation === `ERASE ${selected.join(' ')}`);
  const submit = () => {
    if (!valid) return;
    void action.act(
      () =>
        api.post('/restore/pool-mappings', {
          restoreOperationId,
          mappings: [
            {
              poolId: pool.id,
              diskSerials: selected,
              adoptExisting: method === 'adopt',
              typedConfirmation: confirmation,
            },
          ],
        }),
      onClose,
    );
  };
  return (
    <Dialog
      open
      title={`Assign disks to ${pool.name || pool.id}`}
      onClose={onClose}
      busy={action.busy}
      dirty={selected.length > 0 || confirmation !== '' || acknowledged}
      description="Restore this pool's recorded identity using replacement disks or an existing filesystem."
      footer={
        <>
          <Button
            variant={method === 'adopt' ? 'primary' : 'danger'}
            disabled={action.disabled || !valid}
            busy={action.busy}
            onClick={submit}
          >
            {method === 'adopt' ? 'Adopt filesystem' : 'Recreate pool'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <label>
          Assignment method
          <select
            value={method}
            disabled={action.busy}
            onChange={(e) => {
              setMethod(e.target.value);
              setSelected([]);
              setConfirmation('');
              setAcknowledged(false);
              action.setError('');
            }}
          >
            <option value="recreate">Recreate on blank disks</option>
            <option value="adopt">Adopt an existing ext4 filesystem</option>
          </select>
        </label>
        <Notice tone="warning">
          {method === 'adopt'
            ? 'Adoption preserves this filesystem. Verify that it contains the expected folder data before continuing.'
            : 'Selected blank disks will be formatted. This creates an empty pool; previous local-only data is lost. Protected file data still needs its storage feature to restore it.'}
        </Notice>
        {disks.isPending && <p role="status">Loading disk identities…</p>}
        {disks.isError && (
          <Notice tone="danger" role="alert">
            Disks could not be loaded. <Button onClick={() => void disks.refetch()}>Retry</Button>
          </Notice>
        )}
        <fieldset disabled={action.busy}>
          <legend>
            {method === 'adopt'
              ? 'Choose one unassigned ext4 disk'
              : 'Choose blank replacement disks'}
          </legend>
          {eligible.map((d) => (
            <label key={d.serial} className="inline-label">
              <input
                type="checkbox"
                checked={selected.includes(d.serial)}
                onChange={(e) => {
                  setSelected(
                    e.target.checked
                      ? method === 'adopt'
                        ? [d.serial]
                        : [...selected, d.serial]
                      : selected.filter((s) => s !== d.serial),
                  );
                  setConfirmation('');
                }}
              />
              {d.serial} · {d.devicePath}
              {d.sizeBytes ? ` · ${(Number(d.sizeBytes) / 1e9).toFixed(1)} GB` : ''}
            </label>
          ))}
          {disks.data && !eligible.length && (
            <p>
              No eligible disks. Attach a separate data disk; the system disk and disks assigned to
              another pool cannot be selected.
            </p>
          )}
        </fieldset>
        {method === 'adopt' ? (
          <label className="inline-label">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={action.busy}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            I verified that this filesystem contains the data for this pool.
          </label>
        ) : (
          <Field
            label="Erase confirmation"
            value={confirmation}
            disabled={action.busy}
            onChange={(e) => setConfirmation(e.target.value)}
            hint={selected.length ? `Type ERASE ${selected.join(' ')}` : 'Choose disks first.'}
            autoComplete="off"
          />
        )}
        {!canMutate && (
          <Notice role="status">Writes are unavailable. Your disk selection is retained.</Notice>
        )}
        {action.error && (
          <Notice tone="danger" role="alert">
            {action.error}
          </Notice>
        )}
      </div>
    </Dialog>
  );
}
