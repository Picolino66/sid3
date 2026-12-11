import { test, describe } from 'node:test';
import assert from 'node:assert';
import { WorkspacePreferencesService } from './workspace-preferences.service.js';

describe('WorkspacePreferencesService', () => {
  test('cycles density and persists recent resources up to 8 items without duplicates', () => {
    const service = new WorkspacePreferencesService();
    assert.strictEqual(service.density(), 'default');

    assert.strictEqual(service.cycleDensity(), 'comfortable');
    assert.strictEqual(service.cycleDensity(), 'compact');
    assert.strictEqual(service.cycleDensity(), 'default');

    for (let i = 1; i <= 10; i += 1) {
      service.recordRecent({ kind: 'bucket', id: `b-${i}`, label: `Bucket ${i}`, route: '/files' });
    }
    assert.strictEqual(service.recentResources().length, 8);
    assert.strictEqual(service.recentResources()[0]?.id, 'b-10');

    service.recordRecent({ kind: 'bucket', id: 'b-5', label: 'Bucket 5', route: '/files' });
    assert.strictEqual(service.recentResources().length, 8);
    assert.strictEqual(service.recentResources()[0]?.id, 'b-5');
  });
});
