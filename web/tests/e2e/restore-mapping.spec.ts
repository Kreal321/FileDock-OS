import { expect, test } from '@playwright/test';
import { addonAppliance } from '../fixtures/addon-appliance.ts';
for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 360, height: 800 },
  { width: 1280, height: 400 },
]) {
  test(`restore pool assignment is bounded and deliberate at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    await addonAppliance(page);
    await page.setViewportSize(viewport);
    await page.route('**/api/v1/restore/report', (r) =>
      r.fulfill({
        json: {
          restoreOperationId: 'restore-fixture',
          snapshotTakenAt: '2026-11-29T00:00:00Z',
          items: [{ kind: 'Pool', id: 'missing-pool', name: 'Media', status: 'PoolUnmapped' }],
        },
      }),
    );
    await page.route('**/api/v1/disks', (r) =>
      r.fulfill({
        json: {
          items: [
            {
              serial: 'blank-fixture',
              devicePath: '/dev/sdb',
              sizeBytes: '20000000000',
              isBlank: true,
            },
            { serial: 'system-fixture', devicePath: '/dev/sda', isSystemDisk: true },
          ],
        },
      }),
    );
    let writes = 0;
    await page.route('**/api/v1/restore/pool-mappings', async (r) => {
      writes++;
      await r.fulfill({ status: 409, json: { detail: 'disk.not_blank' } });
    });
    await page.goto('/#/dashboard');
    await page.getByRole('button', { name: 'Assign disks to Media' }).click();
    const dialog = page.getByRole('dialog', { name: 'Assign disks to Media' });
    await expect(dialog.getByRole('checkbox', { name: /blank-fixture/ })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /system-fixture/ })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(1);
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    expect(Math.abs(bounds!.x + bounds!.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(1);
    expect(bounds!.x).toBeGreaterThanOrEqual(16);
    expect(bounds!.y).toBeGreaterThanOrEqual(16);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height - 16);
    await page.screenshot({ path: info.outputPath('restore-mapping.png'), fullPage: false });
    await dialog.getByRole('checkbox', { name: /blank-fixture/ }).check();
    await expect(dialog.getByRole('button', { name: 'Recreate pool' })).toBeDisabled();
    await dialog.getByLabel('Erase confirmation').fill('ERASE blank-fixture');
    await dialog.getByRole('button', { name: 'Recreate pool' }).click();
    await expect(dialog.getByRole('alert')).toContainText('disk.not_blank');
    await expect(dialog.getByRole('checkbox', { name: /blank-fixture/ })).toBeChecked();
    expect(writes).toBe(1);
  });
}
