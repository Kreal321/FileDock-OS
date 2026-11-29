import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RestoreReport } from './RestoreReport.tsx';
const report = {
  restoreOperationId: 'restore-1',
  snapshotTakenAt: '2026-11-29T00:00:00Z',
  folders: [],
  items: [{ kind: 'Pool', id: 'pool-1', name: 'Media', status: 'PoolUnmapped', detail: '' }],
};
function mount(canMutate = true) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return new Response(
      JSON.stringify(
        url.includes('/disks')
          ? {
              items: [
                { serial: 'os', devicePath: '/dev/sda', isSystemDisk: true, isBlank: false },
                {
                  serial: 'blank',
                  devicePath: '/dev/sdb',
                  isSystemDisk: false,
                  isBlank: true,
                  poolId: '',
                },
                {
                  serial: 'used',
                  devicePath: '/dev/sdc',
                  isSystemDisk: false,
                  isBlank: false,
                  poolId: 'another',
                  existingFilesystem: 'ext4',
                },
                {
                  serial: 'adopt',
                  devicePath: '/dev/sdd',
                  isSystemDisk: false,
                  isBlank: false,
                  poolId: '',
                  existingFilesystem: 'ext4',
                },
              ],
            }
          : report,
      ),
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RestoreReport canMutate={canMutate} />
    </QueryClientProvider>,
  );
  return fetcher;
}
test('missing pool assignment requires eligible disks and exact erase confirmation', async () => {
  const fetcher = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Assign disks to Media' }));
  const dialog = screen.getByRole('dialog', { name: 'Assign disks to Media' });
  const disk = await within(dialog).findByRole('checkbox', { name: /blank/ });
  expect(within(dialog).queryByRole('checkbox', { name: /os|used|adopt/ })).not.toBeInTheDocument();
  const submit = within(dialog).getByRole('button', { name: 'Recreate pool' });
  expect(submit).toBeDisabled();
  fireEvent.click(disk);
  fireEvent.change(within(dialog).getByLabelText('Erase confirmation'), {
    target: { value: 'ERASE wrong' },
  });
  expect(submit).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText('Erase confirmation'), {
    target: { value: 'ERASE blank' },
  });
  expect(submit).toBeEnabled();
  expect(fetcher.mock.calls.every((c) => !String(c[0]).includes('/pool-mappings'))).toBe(true);
});
test('adoption offers only an unassigned ext4 disk and needs explicit data acknowledgement', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Assign disks to Media' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Assignment method'), {
    target: { value: 'adopt' },
  });
  fireEvent.click(await within(dialog).findByRole('checkbox', { name: /adopt/ }));
  expect(within(dialog).getByRole('button', { name: 'Adopt filesystem' })).toBeDisabled();
  fireEvent.click(within(dialog).getByLabelText(/I verified that this filesystem/));
  expect(within(dialog).getByRole('button', { name: 'Adopt filesystem' })).toBeEnabled();
});
test('Core outage keeps restore report visible and disables assignment and dismissal', async () => {
  mount(false);
  expect(await screen.findByRole('heading', { name: 'Restore report' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Assign disks to Media' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Dismiss this report' })).toBeDisabled();
});

test('failed assignment keeps the selection and sends only the exact selected identities', async () => {
  const fetcher = mount();
  fetcher.mockImplementation(async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/restore/pool-mappings'))
      return new Response(JSON.stringify({ detail: 'disk.not_blank' }), { status: 409 });
    return new Response(
      JSON.stringify(
        String(input).includes('/disks')
          ? { items: [{ serial: 'blank', devicePath: '/dev/sdb', isBlank: true }] }
          : report,
      ),
    );
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Assign disks to Media' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(await within(dialog).findByRole('checkbox', { name: /blank/ }));
  fireEvent.change(within(dialog).getByLabelText('Erase confirmation'), {
    target: { value: 'ERASE blank' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Recreate pool' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('disk.not_blank');
  expect(within(dialog).getByRole('checkbox', { name: /blank/ })).toBeChecked();
  expect(within(dialog).getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  const call = vi
    .mocked(fetch)
    .mock.calls.find((c) => String(c[0]).endsWith('/restore/pool-mappings'));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    restoreOperationId: 'restore-1',
    mappings: [
      {
        poolId: 'pool-1',
        diskSerials: ['blank'],
        adoptExisting: false,
        typedConfirmation: 'ERASE blank',
      },
    ],
  });
});
