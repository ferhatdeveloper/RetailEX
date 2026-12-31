/**
 * User API - Direct PostgreSQL Implementation
 */

import { postgres, ERP_SETTINGS, DB_SETTINGS } from '../postgres';
import { shouldUseTenantPostgrestApi } from '../../config/postgrest.config';
import { normalizeLoginChannelFlag } from '../../utils/userLoginChannels';

/** Kullanıcının görebileceği (firma, dönem) çifti */
export interface UserAllowedPeriod {
    firm_nr: string;
    period_nr: number;
}

export interface User {
    id: string;
    username: string;
    email?: string;
    full_name: string;
    role: string; // Legacy role name
    role_id?: string;
    role_name?: string; // From join
    store_id?: string;
    store_name?: string; // From join
    phone?: string;
    is_active: boolean;
    last_login_at?: string;
    created_at: string;
    updated_at: string;
    /** Kullanıcının erişebileceği firma numaraları. Boş = sadece firm_nr */
    allowed_firm_nrs?: string[];
    /** Görebileceği (firm_nr, period_nr) çiftleri. Boş = seçili firmalarda tüm dönemler */
    allowed_periods?: UserAllowedPeriod[];
    /** Görebileceği mağaza/depo (stores) id listesi. Boş = tümü */
    allowed_store_ids?: string[];
    /** Tarayıcıdan giriş. Boş = izinli */
    can_login_web?: boolean;
    /** Masaüstü (Tauri) giriş. Boş = izinli */
    can_login_desktop?: boolean;
    /** Mobil uygulama giriş. Boş = izinli */
    can_login_mobile?: boolean;
}

/** PG / bridge boolean (true|false|'t'|'f'|0|1) → net boolean */
function normalizeIsActive(value: unknown): boolean {
    if (value === false || value === 0 || value === '0') return false;
    if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        if (v === 'false' || v === 'f' || v === 'n' || v === 'no' || v === 'off') return false;
    }
    return value == null ? true : Boolean(value);
}

function isAdminUser(u: Pick<User, 'role' | 'role_name'> | null | undefined): boolean {
    return (u?.role_name || u?.role || '').toLowerCase() === 'admin';
}

function padFirmNr(value: unknown): string {
    const digits = String(value ?? '').replace(/\D/g, '');
    if (!digits) return String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
    return digits.length <= 3 ? digits.padStart(3, '0') : digits;
}

function sameFirmNr(rowFirm: unknown, expected: unknown): boolean {
    return padFirmNr(rowFirm) === padFirmNr(expected);
}

function parseJsonArray(value: unknown): any[] {
    if (value == null) return [];
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }
    return [];
}

function flattenRestUserRow(row: any): any {
    if (!row || typeof row !== 'object') return row;
    const roleName = row.role_name || row.roles?.name || row.role;
    const storeName = row.store_name || row.stores?.name;
    const { roles: _roles, stores: _stores, ...rest } = row;
    return { ...rest, role_name: roleName, store_name: storeName };
}

const USER_LIST_SELECT =
    'id,firm_nr,username,full_name,email,phone,role,role_id,store_id,is_active,last_login_at,allowed_firm_nrs,allowed_periods,allowed_store_ids,created_at,updated_at,roles(name),stores(name)';

export const userAPI = {
    /**
     * Get all users
     */
    async getAll(): Promise<User[]> {
        const firmNr = padFirmNr(ERP_SETTINGS.firmNr);
        if (shouldUseTenantPostgrestApi() || DB_SETTINGS.connectionProvider === 'rest_api') {
            try {
                const restRows = await this.getAllFromPostgrest(firmNr);
                if (restRows.length > 0) return restRows;
            } catch (error) {
                console.warn('[UserAPI] getAll PostgREST failed, SQL deneniyor:', error);
            }
        }
        try {
            const { rows } = await postgres.query(
                `SELECT u.*, s.name as store_name, r.name as role_name
         FROM users u 
         LEFT JOIN stores s ON u.store_id = s.id 
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE LPAD(REGEXP_REPLACE(COALESCE(u.firm_nr, ''), '[^0-9]', '', 'g'), 3, '0') = $1
         ORDER BY u.username ASC`,
                [firmNr]
            );
            return (rows || [])
                .map((r: any) => this.mapRow(r))
                .filter((u): u is User => u != null);
        } catch (error) {
            console.error('[UserAPI] getAll failed:', error);
            return [];
        }
    },

    async getAllFromPostgrest(firmNr: string): Promise<User[]> {
        const { postgrest } = await import('./postgrestClient');
        let rows: any[] = [];
        try {
            const embedded = await postgrest.get<any[]>(
                '/users',
                { select: USER_LIST_SELECT, order: 'username.asc' },
                { schema: 'public' }
            );
            rows = Array.isArray(embedded) ? embedded : [];
        } catch {
            const plain = await postgrest.get<any[]>(
                '/users',
                {
                    select:
                        'id,firm_nr,username,full_name,email,phone,role,role_id,store_id,is_active,last_login_at,allowed_firm_nrs,allowed_periods,allowed_store_ids,created_at,updated_at',
                    order: 'username.asc',
                },
                { schema: 'public' }
            );
            rows = Array.isArray(plain) ? plain : [];
        }
        return rows
            .map((r) => this.mapRow(flattenRestUserRow(r)))
            .filter((u): u is User => u != null)
            .filter((u) => sameFirmNr((u as any).firm_nr, firmNr));
    },

    /**
     * Get user by ID
     */
    async getById(id: string): Promise<User | null> {
        const firmNr = padFirmNr(ERP_SETTINGS.firmNr);
        if (shouldUseTenantPostgrestApi() || DB_SETTINGS.connectionProvider === 'rest_api') {
            try {
                const all = await this.getAllFromPostgrest(firmNr);
                const found = all.find((u) => u.id === id);
                if (found) return found;
            } catch (error) {
                console.warn('[UserAPI] getById PostgREST failed, SQL deneniyor:', error);
            }
        }
        try {
            const { rows } = await postgres.query(
                `SELECT u.*, s.name as store_name, r.name as role_name
         FROM users u 
         LEFT JOIN stores s ON u.store_id = s.id 
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE u.id = $1
           AND LPAD(REGEXP_REPLACE(COALESCE(u.firm_nr, ''), '[^0-9]', '', 'g'), 3, '0') = $2`,
                [id, firmNr]
            );
            return rows[0] ? this.mapRow(rows[0]) : null;
        } catch (error) {
            console.error('[UserAPI] getById failed:', error);
            return null;
        }
    },

    /**
     * Create new user
     */
    async create(user: any): Promise<User | null> {
        try {
            const firmNr = (Array.isArray(user.allowed_firm_nrs) && user.allowed_firm_nrs.length > 0)
                ? user.allowed_firm_nrs[0]
                : ERP_SETTINGS.firmNr;
            const allowedFirmNrs = Array.isArray(user.allowed_firm_nrs) ? JSON.stringify(user.allowed_firm_nrs) : '[]';
            const allowedPeriods = Array.isArray(user.allowed_periods) ? JSON.stringify(user.allowed_periods) : '[]';
            const allowedStoreIds = Array.isArray(user.allowed_store_ids) ? JSON.stringify(user.allowed_store_ids) : '[]';
            const canLoginWeb = normalizeLoginChannelFlag(user.can_login_web);
            const canLoginDesktop = normalizeLoginChannelFlag(user.can_login_desktop);
            const canLoginMobile = normalizeLoginChannelFlag(user.can_login_mobile);
            try {
                const { rows } = await postgres.query(
                    `INSERT INTO users (username, password_hash, full_name, role, role_id, store_id, phone, email, is_active, firm_nr, allowed_firm_nrs, allowed_periods, allowed_store_ids, can_login_web, can_login_desktop, can_login_mobile) 
         VALUES ($1, crypt($2, gen_salt('bf')), $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14, $15, $16) RETURNING *`,
                    [
                        user.username,
                        user.password,
                        user.full_name,
                        user.role || 'cashier',
                        user.role_id || null,
                        user.store_id || null,
                        user.phone || '',
                        user.email || '',
                        true,
                        firmNr,
                        allowedFirmNrs,
                        allowedPeriods,
                        allowedStoreIds,
                        canLoginWeb,
                        canLoginDesktop,
                        canLoginMobile
                    ]
                );
                return this.mapRow(rows[0]);
            } catch (insertErr: unknown) {
                const msg = String((insertErr as { message?: string })?.message || insertErr || '');
                if (!/can_login_(web|desktop|mobile)/i.test(msg)) throw insertErr;
                const { rows } = await postgres.query(
                    `INSERT INTO users (username, password_hash, full_name, role, role_id, store_id, phone, email, is_active, firm_nr, allowed_firm_nrs, allowed_periods, allowed_store_ids) 
         VALUES ($1, crypt($2, gen_salt('bf')), $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb) RETURNING *`,
                    [
                        user.username,
                        user.password,
                        user.full_name,
                        user.role || 'cashier',
                        user.role_id || null,
                        user.store_id || null,
                        user.phone || '',
                        user.email || '',
                        true,
                        firmNr,
                        allowedFirmNrs,
                        allowedPeriods,
                        allowedStoreIds
                    ]
                );
                return this.mapRow(rows[0]);
            }
        } catch (error) {
            console.error('[UserAPI] create failed:', error);
            throw error;
        }
    },

    mapRow(r: any): User | null {
        if (!r) return null;
        const allowedFirmNrs = parseJsonArray(r.allowed_firm_nrs);
        const allowedPeriods = parseJsonArray(r.allowed_periods);
        const allowedStoreIds = parseJsonArray(r.allowed_store_ids);
        return {
            ...r,
            is_active: normalizeIsActive(r.is_active),
            allowed_firm_nrs: allowedFirmNrs,
            allowed_periods: allowedPeriods,
            allowed_store_ids: allowedStoreIds,
            can_login_web: normalizeLoginChannelFlag(r.can_login_web),
            can_login_desktop: normalizeLoginChannelFlag(r.can_login_desktop),
            can_login_mobile: normalizeLoginChannelFlag(r.can_login_mobile),
        };
    },

    /** Firmadaki diğer admin sayısı (hedef hariç; aktif/pasif fark etmez) */
    async countOtherAdmins(excludeUserId: string): Promise<number> {
        try {
            const { rows } = await postgres.query(
                `SELECT COUNT(*)::int AS cnt
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE u.firm_nr = $1
           AND u.id <> $2
           AND LOWER(COALESCE(NULLIF(TRIM(r.name), ''), NULLIF(TRIM(u.role), ''), '')) = 'admin'`,
                [ERP_SETTINGS.firmNr, excludeUserId]
            );
            return Number(rows?.[0]?.cnt ?? 0);
        } catch (error) {
            console.error('[UserAPI] countOtherAdmins failed:', error);
            return 0;
        }
    },

    /** Firmadaki diğer aktif admin sayısı (hedef hariç) */
    async countOtherActiveAdmins(excludeUserId: string): Promise<number> {
        try {
            const { rows } = await postgres.query(
                `SELECT COUNT(*)::int AS cnt
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         WHERE u.firm_nr = $1
           AND u.id <> $2
           AND u.is_active = true
           AND LOWER(COALESCE(NULLIF(TRIM(r.name), ''), NULLIF(TRIM(u.role), ''), '')) = 'admin'`,
                [ERP_SETTINGS.firmNr, excludeUserId]
            );
            return Number(rows?.[0]?.cnt ?? 0);
        } catch (error) {
            console.error('[UserAPI] countOtherActiveAdmins failed:', error);
            return 0;
        }
    },

    /**
     * Update user
     */
    async update(id: string, updates: any): Promise<User | null> {
        try {
            const fields: string[] = [];
            const values: any[] = [];
            let i = 1;
            const uuidKeys = ['store_id', 'role_id'];

            // Son aktif admin'i pasifleştirmeyi engelle
            if (updates.is_active === false || updates.is_active === 0 || updates.is_active === 'false') {
                const current = await this.getById(id);
                if (current && isAdminUser(current) && normalizeIsActive(current.is_active)) {
                    const others = await this.countOtherActiveAdmins(id);
                    if (others < 1) {
                        throw new Error('Son aktif admin kullanıcı pasif yapılamaz.');
                    }
                }
            }

            const jsonbKeys = ['allowed_firm_nrs', 'allowed_periods', 'allowed_store_ids'];
            Object.entries(updates).forEach(([key, value]) => {
                if (key !== 'id' && key !== 'password' && key !== 'role_name' && key !== 'store_name' && value !== undefined) {
                    if (jsonbKeys.includes(key)) {
                        fields.push(`${key} = $${i++}::jsonb`);
                        values.push(JSON.stringify(Array.isArray(value) ? value : value));
                    } else if (key === 'is_active') {
                        fields.push(`${key} = $${i++}`);
                        values.push(normalizeIsActive(value));
                    } else if (key === 'can_login_web' || key === 'can_login_desktop' || key === 'can_login_mobile') {
                        fields.push(`${key} = $${i++}`);
                        values.push(normalizeLoginChannelFlag(value));
                    } else {
                        const normalized = (uuidKeys.includes(key) && (value === '' || value == null)) ? null : value;
                        fields.push(`${key} = $${i++}`);
                        values.push(normalized);
                    }
                }
            });

            // Special handling for password
            if (updates.password) {
                fields.push(`password_hash = crypt($${i++}, gen_salt('bf'))`);
                values.push(updates.password);
            }

            if (fields.length === 0) return this.getById(id);

            values.push(id);
            values.push(ERP_SETTINGS.firmNr);
            try {
                const { rows } = await postgres.query(
                    `UPDATE users SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} AND firm_nr = $${i + 1} RETURNING *`,
                    values
                );
                return rows[0] ? this.mapRow(rows[0]) : null;
            } catch (updateErr: unknown) {
                const msg = String((updateErr as { message?: string })?.message || updateErr || '');
                if (!/can_login_(web|desktop|mobile)/i.test(msg)) throw updateErr;
                const retryUpdates = { ...updates };
                delete retryUpdates.can_login_web;
                delete retryUpdates.can_login_desktop;
                delete retryUpdates.can_login_mobile;
                return this.update(id, retryUpdates);
            }
        } catch (error) {
            console.error('[UserAPI] update failed:', error);
            throw error;
        }
    },

    /**
     * Delete user (hard delete). Soft-delete (is_active=false) pasifleştirme ile karışmasın;
     * pasif kullanıcılar da listeden gerçekten silinebilsin.
     * @param actingUserId — kendi hesabını silmeyi engellemek için oturum kullanıcı id
     */
    async delete(id: string, actingUserId?: string | null): Promise<boolean> {
        try {
            if (actingUserId && actingUserId === id) {
                throw new Error('Kendi hesabınızı silemezsiniz.');
            }

            const target = await this.getById(id);
            if (!target) {
                throw new Error('Kullanıcı bulunamadı.');
            }

            if (isAdminUser(target)) {
                const otherAdmins = await this.countOtherAdmins(id);
                if (otherAdmins < 1) {
                    throw new Error('Sistemdeki son admin kullanıcı silinemez.');
                }
            }

            const { rowCount } = await postgres.query(
                `DELETE FROM users WHERE id = $1 AND firm_nr = $2`,
                [id, ERP_SETTINGS.firmNr]
            );
            return rowCount > 0;
        } catch (error: any) {
            console.error('[UserAPI] delete failed:', error);
            const msg = String(error?.message || error || '');
            // FK kısıtı (bağlı kayıtlar)
            if (/foreign key|violates foreign key|23503/i.test(msg)) {
                throw new Error(
                    'Bu kullanıcıya bağlı kayıtlar var; silinemez. Pasif bırakabilirsiniz.'
                );
            }
            throw error instanceof Error ? error : new Error(msg || 'Kullanıcı silinemedi.');
        }
    }
};

