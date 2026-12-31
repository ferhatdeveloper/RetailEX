/**
 * Roles API - PostgreSQL Implementation
 */

import { postgres, DB_SETTINGS } from '../postgres';
import { shouldUseTenantPostgrestApi } from '../../config/postgrest.config';

export interface Permission {
    id: string;
    name: string;
    description: string;
    category: 'pos' | 'management' | 'reports' | 'settings';
}

export interface Role {
    id: string;
    name: string;
    description: string;
    permissions: any[]; // Supports both legacy string arrays and new structured JSON
    userCount: number;
    color: string;
    is_system_role?: boolean;
    /** Giriş sonrası yönlendirilecek modül: restaurant, pos, management, wms, beauty veya boş */
    landing_route?: string | null;
}

export const roleAPI = {
    /**
     * Get all roles
     */
    mapRoleRow(r: any): Role {
        let perms = r.permissions;
        if (typeof perms === 'string') {
            try { perms = JSON.parse(perms); } catch { perms = []; }
        }
        if (!Array.isArray(perms)) perms = [];
        return {
            id: r.id,
            name: r.name,
            description: r.description,
            permissions: perms,
            userCount: parseInt(r.user_count) || 0,
            color: r.color || '#3B82F6',
            is_system_role: r.is_system_role,
            landing_route: r.landing_route ?? null
        };
    },

    async getAll(): Promise<Role[]> {
        if (shouldUseTenantPostgrestApi() || DB_SETTINGS.connectionProvider === 'rest_api') {
            try {
                const { postgrest } = await import('./postgrestClient');
                const [rows, userRows] = await Promise.all([
                    postgrest.get<any[]>(
                        '/roles',
                        { select: '*', order: 'name.asc' },
                        { schema: 'public' }
                    ),
                    postgrest.get<any[]>(
                        '/users',
                        { select: 'id,role_id' },
                        { schema: 'public' }
                    ).catch(() => []),
                ]);
                if (Array.isArray(rows) && rows.length > 0) {
                    const counts = new Map<string, number>();
                    for (const u of Array.isArray(userRows) ? userRows : []) {
                        const rid = String(u?.role_id || '').trim();
                        if (!rid) continue;
                        counts.set(rid, (counts.get(rid) || 0) + 1);
                    }
                    return rows.map((r) => this.mapRoleRow({ ...r, user_count: counts.get(String(r.id)) || 0 }));
                }
            } catch (error) {
                console.warn('[RoleAPI] getAll PostgREST failed, SQL deneniyor:', error);
            }
        }
        try {
            const { rows } = await postgres.query(`
        SELECT r.*, 
        (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) as user_count
        FROM roles r
        ORDER BY r.name ASC
      `);

            return rows.map(r => this.mapRoleRow(r));
        } catch (error) {
            console.error('[RoleAPI] getAll failed:', error);
            return [];
        }
    },

    /**
     * Create new role
     */
    async create(role: Omit<Role, 'id' | 'userCount'>): Promise<Role | null> {
        try {
            const { rows } = await postgres.query(
                `INSERT INTO roles (name, description, permissions, color, landing_route) 
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
                [role.name, role.description, JSON.stringify(role.permissions), role.color, role.landing_route ?? null]
            );
            const r = rows[0];
            if (!r) return null;
            let perms = r.permissions;
            if (typeof perms === 'string') {
                try { perms = JSON.parse(perms); } catch { perms = []; }
            }
            return {
                id: r.id,
                name: r.name,
                description: r.description,
                permissions: Array.isArray(perms) ? perms : [],
                userCount: 0,
                color: r.color || '#3B82F6',
                is_system_role: r.is_system_role,
                landing_route: r.landing_route ?? null,
            };
        } catch (error) {
            console.error('[RoleAPI] create failed:', error);
            throw error;
        }
    },

    /**
     * Update role
     */
    async update(id: string, updates: Partial<Role>): Promise<Role | null> {
        try {
            const fields: string[] = [];
            const values: any[] = [];
            let i = 1;

            if (updates.name !== undefined) { fields.push(`name = $${i++}`); values.push(updates.name); }
            if (updates.description !== undefined) { fields.push(`description = $${i++}`); values.push(updates.description); }
            if (updates.permissions !== undefined) { fields.push(`permissions = $${i++}`); values.push(JSON.stringify(updates.permissions)); }
            if (updates.color !== undefined) { fields.push(`color = $${i++}`); values.push(updates.color); }
            if (updates.landing_route !== undefined) { fields.push(`landing_route = $${i++}`); values.push(updates.landing_route || null); }

            if (fields.length === 0) return null;

            values.push(id);
            const { rows } = await postgres.query(
                `UPDATE roles SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
                values
            );
            return rows[0];
        } catch (error) {
            console.error('[RoleAPI] update failed:', error);
            throw error;
        }
    },

    /**
     * Delete role
     */
    async delete(id: string): Promise<boolean> {
        try {
            const { rowCount } = await postgres.query(
                `DELETE FROM roles WHERE id = $1 AND is_system_role = false`,
                [id]
            );
            return rowCount > 0;
        } catch (error) {
            console.error('[RoleAPI] delete failed:', error);
            return false;
        }
    }
};
