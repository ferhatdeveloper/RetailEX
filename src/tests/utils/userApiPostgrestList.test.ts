import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('kullanıcı listesi PostgREST yolu', () => {
    it('rest_api kiracıda users ve roles PostgREST ile okunur', () => {
        const users = readFileSync('src/services/api/users.ts', 'utf8');
        const roles = readFileSync('src/services/api/roles.ts', 'utf8');
        const ui = readFileSync('src/components/system/UserManagementModule.tsx', 'utf8');
        expect(users).toContain('getAllFromPostgrest');
        expect(users).toContain("'/users'");
        expect(users).toContain('shouldUseTenantPostgrestApi');
        expect(users).toContain('LPAD(REGEXP_REPLACE');
        expect(roles).toContain("'/roles'");
        expect(roles).toContain("'/users'");
        expect(roles).toContain('user_count');
        expect(roles).toContain('shouldUseTenantPostgrestApi');
        expect(ui).toContain('usersLoadFailed');
        expect(ui).toContain('usersLoadEmptyHint');
        expect(ui).toContain('loadData()');
    });
});
