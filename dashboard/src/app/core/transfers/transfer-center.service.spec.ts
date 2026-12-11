import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { HttpEventType, HttpResponse } from '@angular/common/http';
import { Subject, Subscription } from 'rxjs';
import { TransferCenterService } from './transfer-center.service.js';

describe('TransferCenterService', () => {
  test('tracks upload progress, completion, cancellation, and clears finished transfers', () => {
    const injector = Injector.create({ providers: [] });
    const service = runInInjectionContext(injector, () => new TransferCenterService());
    const stream = new Subject<any>();
    let unsubscribed = false;

    service.setAdapterForTesting({
      uploadObjectWithProgress: () => ({
        subscribe: (obs) => {
          const s = stream.subscribe(obs);
          return new Subscription(() => {
            unsubscribed = true;
            s.unsubscribe();
          });
        }
      })
    });

    const fileA = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    service.enqueueUploads({
      projectId: 'p1',
      bucketId: 'b1',
      bucketName: 'docs',
      prefix: '2027',
      files: [fileA]
    });

    assert.strictEqual(service.items().length, 1);
    assert.strictEqual(service.items()[0]?.key, '2027/hello.txt');
    assert.strictEqual(service.items()[0]?.status, 'active');

    stream.next({ type: HttpEventType.UploadProgress, loaded: 3, total: 5 });
    assert.strictEqual(service.items()[0]?.percent, 60);

    stream.next(new HttpResponse({ status: 201 }));
    assert.strictEqual(service.items()[0]?.status, 'completed');
    assert.strictEqual(service.items()[0]?.percent, 100);

    const fileB = new File(['world'], 'world.txt', { type: 'text/plain' });
    service.enqueueUploads({
      projectId: 'p1',
      bucketId: 'b1',
      bucketName: 'docs',
      prefix: '',
      files: [fileB]
    });
    const activeId = service.items()[0]!.id;
    service.cancel(activeId);
    assert.strictEqual(unsubscribed, true);
    assert.strictEqual(service.items()[0]?.status, 'cancelled');

    service.clearFinished();
    assert.strictEqual(service.items().length, 0);
  });
});
