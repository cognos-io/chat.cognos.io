import { TestBed } from '@angular/core/testing';

import { describe, expect, it } from 'vitest';

import { AuthService } from './auth.service';
import { BillingService } from './billing.service';
import { CognosApiService } from './cognos-api.service';
import { CryptoService } from './crypto.service';
import { ProjectService } from './project.service';
import { ScopedMemoryService } from './scoped-memory.service';
import { UserPreferencesService } from './user-preferences.service';
import { VaultService } from './vault.service';

describe('Project memory access', () => {
  it.each([
    ['other', '', true, false, true],
    ['other', '', false, true, false],
    ['other', '', undefined, true, false],
    ['me', '', false, true, true],
    ['me', '', true, false, false],
    ['me', 'org', false, true, false],
    ['me', 'org', true, false, true],
  ] as const)(
    'creator %s, Organisation %s, Project %s, personal %s',
    (creator, organisation, project_memory_enabled, personal, expected) => {
      TestBed.configureTestingModule({
        providers: [
          ...[
            CognosApiService,
            CryptoService,
            VaultService,
            UserPreferencesService,
          ].map((provide) => ({ provide, useValue: {} })),
          { provide: AuthService, useValue: { user: () => ({ id: 'me' }) } },
          {
            provide: BillingService,
            useValue: { entitlements: () => ({ project_memory: personal }) },
          },
          {
            provide: ProjectService,
            useValue: {
              projects: () => [
                {
                  record: {
                    id: 'project',
                    creator,
                    organisation,
                    project_memory_enabled,
                  },
                },
              ],
            },
          },
        ],
      });
      const service = TestBed.inject(ScopedMemoryService);
      expect(service.canUseProjectMemory('project')).toBe(expected);
      expect(service.canUseProjectMemory('missing')).toBe(false);
    },
  );
});
