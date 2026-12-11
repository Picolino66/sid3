import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { UniversalCommandService } from './universal-command.service.js';

describe('UniversalCommandService', () => {
  test('opens, closes, toggles, and filters deterministic commands', () => {
    const injector = Injector.create({ providers: [] });
    const service = runInInjectionContext(injector, () => new UniversalCommandService());
    assert.strictEqual(service.isOpen(), false);

    service.open('bucket');
    assert.strictEqual(service.isOpen(), true);
    assert.strictEqual(service.initialQuery(), 'bucket');

    service.toggle();
    assert.strictEqual(service.isOpen(), false);

    const commands = [
      { id: '1', group: 'Navegação', title: 'Topologia & Storage', icon: 'topology', keywords: 'buckets pools', action: () => undefined },
      { id: '2', group: 'Ações', title: 'Alternar tema claro/escuro', icon: 'sun', keywords: 'theme dark', action: () => undefined }
    ];
    const matched = service.filterCommands(commands, 'pool');
    assert.strictEqual(matched.length, 1);
    assert.strictEqual(matched[0]?.id, '1');
  });
});
