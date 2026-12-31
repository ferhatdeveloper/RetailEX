/**
 * PostgreSQL Bridge for Web Environment
 * This server component allows browser clients to execute SQL queries.
 * 
 * SECURITY NOTE: Direct SQL execution from frontend should only be used in 
 * development or secure private networks.
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { normalizeFoodDeliveryChannel } from '../config/foodDeliveryChannels';
import { initProviderPayment } from '../../eticaret/core/payments/registry';
import type { PaymentInitRequest, PaymentProviderConfig } from '../../eticaret/core/payments/types';
import {
  resolveEticaretConnStr,
  resolveEticaretConnStrAsync,
  resolveTenantDatabaseName,
  loadEticaretSettingsFromPg,
  saveEticaretSettingsToPg,
  fetchFirmNrFromPg,
  fetchTenantFirmsFromPg,
  resolveCatalogFirmNr,
  fetchRetailTenantsFromMerkezPg,
  firmNrCandidates,
  getEticaretPool,
} from '../../eticaret/core/server/tenantDbResolve';
import { registerQrMenuBridgeRoutes } from './qrMenuBridge';
import { registerClinicSocialRoutes } from './messaging/clinicSocialBridgeRoutes';
import { findLocaleRepoRoot, registerLocaleJsonRoutes } from './localeJsonBridge';

const app = new Hono();

/** Caller ID: sanal santral webhook → tarayıcı poll. Tek son kayıt (LAN / güvenilir ağ için). */
type CallerIdLast = { phone: string; name?: string; receivedAt: string };
let callerIdLast: CallerIdLast | null = null;
type CallerCustomerLast = {
    phone: string;
    customerName?: string;
    address?: string;
    locationUrl?: string;
    note?: string;
    updatedAt: string;
};
let callerCustomerLast: CallerCustomerLast | null = null;

function deliveryPushTokenOk(
    c: { req: { header: (n: string) => string | undefined; query: (n: string) => string | undefined } },
    bodyToken?: string
): boolean {
    const required = process.env.DELIVERY_PUSH_TOKEN?.trim();
    if (!required) return true;
    const bearer = c.req.header('Authorization')?.replace(/^Bearer\s+/i, '')?.trim();
    const q = c.req.query('token')?.trim();
    const b = bodyToken?.trim();
    return bearer === required || q === required || b === required;
}

function pgDumpTokenOk(
    c: { req: { header: (n: string) => string | undefined; query: (n: string) => string | undefined } },
    bodyToken?: string
): boolean {
    const required = process.env.PG_DUMP_TOKEN?.trim();
    if (!required) return true;
    const bearer = c.req.header('Authorization')?.replace(/^Bearer\s+/i, '')?.trim();
    const q = c.req.query('token')?.trim();
    const b = bodyToken?.trim();
    return bearer === required || q === required || b === required;
}

function resolvePgDumpBinary(): string {
    const envPath = process.env.PG_DUMP_PATH?.trim();
    if (envPath && fs.existsSync(envPath)) return envPath;

    const winPaths = [
        'C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe',
        'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_dump.exe',
        'C:\\Program Files\\PostgreSQL\\15\\bin\\pg_dump.exe',
        'C:\\Program Files\\PostgreSQL\\14\\bin\\pg_dump.exe',
    ];
    for (const p of winPaths) {
        if (fs.existsSync(p)) return p;
    }

    try {
        const isWin = process.platform === 'win32';
        const out = execSync(isWin ? 'where pg_dump' : 'which pg_dump', {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        })
            .trim()
            .split(/\r?\n/)[0]
            ?.trim();
        if (out && fs.existsSync(out)) return out;
    } catch {
        /* PATH yok */
    }

    return 'pg_dump';
}

/** pg_dump çıktısını geçici dosyaya yazar; başarılıysa dosya yolunu döner. */
async function runPgDumpToTempFile(connStr: string): Promise<string> {
    const tmpFile = path.join(os.tmpdir(), `retailex_pg_dump_${Date.now()}.sql`);
    const pgDumpBin = resolvePgDumpBinary();
    const args = ['-d', connStr, '-F', 'p', '--no-owner', '--no-acl', '-f', tmpFile];
    await new Promise<void>((resolve, reject) => {
        const child = spawn(pgDumpBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString();
        });
        child.on('error', (err: Error) => reject(err));
        child.on('close', (code: number | null) => {
            if (code === 0) resolve();
            else reject(new Error(stderr.trim() || `pg_dump çıkış kodu ${code}`));
        });
    });
    return tmpFile;
}

function streamTmpSqlFileAsDownload(tmpFile: string): Response {
    const downloadName = `retailex_full_${Date.now()}.sql`;
    const nodeStream = fs.createReadStream(tmpFile);
    const cleanup = () => {
        fs.unlink(tmpFile, () => {});
    };
    nodeStream.on('close', cleanup);
    nodeStream.on('error', cleanup);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    return new Response(webStream, {
        headers: {
            'Content-Type': 'application/sql; charset=utf-8',
            'Content-Disposition': `attachment; filename="${downloadName}"`,
        },
    });
}

/**
 * PostgREST / SaaS: tarayıcıdaki host (api.*:443) PostgreSQL kablo protokolü değildir.
 * Köprü konteynerinden aynı Docker ağındaki postgres:5432 ile pg_dump (PGRST_DB_URI ile aynı mantık).
 * PG_DUMP_INTERNAL_URI: veritabanı adı OLMADAN, örn. postgres://postgres:PAROLA@postgres:5432
 * İsteğe bağlı: PG_DUMP_ALLOWED_DBS=db1,db2 (virgülle); boşsa yalnızca güvenli isim kalıbı.
 */
function resolveInternalDumpConnStr(databaseRaw: string): string | null {
    const database = databaseRaw.trim();
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(database)) {
        return null;
    }
    const allow = process.env.PG_DUMP_ALLOWED_DBS?.trim();
    if (allow) {
        const ok = new Set(allow.split(',').map((s) => s.trim()).filter(Boolean));
        if (!ok.has(database)) {
            return null;
        }
    }
    const rawBase = process.env.PG_DUMP_INTERNAL_URI?.trim();
    if (!rawBase) {
        return null;
    }
    const conn = rawBase.replace(/\/+$/, '');
    try {
        const u = new URL(conn.includes('://') ? conn : `postgres://${conn}`);
        u.pathname = `/${database}`;
        return u.href;
    } catch {
        return null;
    }
}

function callerIdTokenOk(
    c: { req: { header: (n: string) => string | undefined; query: (n: string) => string | undefined } },
    bodyToken?: string
): boolean {
    const required = process.env.CALLER_ID_PUSH_TOKEN?.trim();
    if (!required) return true;
    const bearer = c.req.header('Authorization')?.replace(/^Bearer\s+/i, '')?.trim();
    const q = c.req.query('token')?.trim();
    const b = bodyToken?.trim();
    return bearer === required || q === required || b === required;
}

// Enable CORS for frontend requests
app.use('*', cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
}));

import { getSharedPgPool, normalizePgPoolKey } from '../utils/pgPoolShared';

function getPool(connStr: string): Pool {
    const key = normalizePgPoolKey(connStr);
    if (!poolsLogged.has(key)) {
        poolsLogged.add(key);
        console.log(`[PG Bridge] Pool: ${key.replace(/:[^:@]+@/, ':***@')}`);
    }
    return getSharedPgPool(connStr);
}

registerClinicSocialRoutes(app, getPool);
registerLocaleJsonRoutes(app, findLocaleRepoRoot());

const poolsLogged = new Set<string>();

/** Logo REST proxy yolları — /api/logo/* bazı reklam engelleyicilerde bloklanır */
export const LOGO_PROXY_ROUTE_PATHS = ['/api/erp-logo-proxy', '/api/logo/proxy'] as const;

app.get('/api/status', (c) => {
    return c.json({
        status: 'RUNNING',
        version: '1.0.0',
        service: 'PostgreSQL Bridge',
        logoProxy: true,
        logoProxyPaths: [...LOGO_PROXY_ROUTE_PATHS],
        marketRatesProxy: true,
        logoAutosync: true,
        openRouterProxy: true,
    });
});

/**
 * OpenRouter chat completions proxy (CORS + anahtar iletimi).
 * Body: { apiKey?, baseUrl?, model, messages, temperature?, max_tokens?, siteUrl?, siteName? }
 * Sunucu env: OPENROUTER_API_KEY (body’de yoksa kullanılır)
 */
app.post('/api/openrouter/chat', async (c) => {
    try {
        const body = await c.req.json();
        const apiKey =
            String(body?.apiKey || '').trim() ||
            String(process.env.OPENROUTER_API_KEY || '').trim();
        if (!apiKey) {
            return c.json(
                {
                    error:
                        'OpenRouter API anahtarı yok. Entegrasyonlar’da girin veya OPENROUTER_API_KEY ortam değişkenini ayarlayın.',
                },
                400
            );
        }
        const model = String(body?.model || '').trim();
        const messages = body?.messages;
        if (!model) return c.json({ error: 'model gerekli' }, 400);
        if (!Array.isArray(messages) || messages.length === 0) {
            return c.json({ error: 'messages gerekli' }, 400);
        }

        let baseUrl = String(body?.baseUrl || 'https://openrouter.ai/api/v1').trim();
        baseUrl = baseUrl.replace(/\/+$/, '');
        let parsedBase: URL;
        try {
            parsedBase = new URL(baseUrl);
        } catch {
            return c.json({ error: 'Geçersiz baseUrl' }, 400);
        }
        if (parsedBase.protocol !== 'https:') {
            return c.json({ error: 'OpenRouter baseUrl yalnızca https olmalı' }, 400);
        }
        const host = parsedBase.hostname.toLowerCase();
        if (host !== 'openrouter.ai' && host !== 'api.openrouter.ai') {
            return c.json({ error: `Host izinli değil: ${host}` }, 403);
        }

        const temperature =
            body?.temperature != null && Number.isFinite(Number(body.temperature))
                ? Number(body.temperature)
                : 0.3;
        const maxTokens =
            body?.max_tokens != null && Number.isFinite(Number(body.max_tokens))
                ? Math.round(Number(body.max_tokens))
                : 2048;

        const headers: Record<string, string> = {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
        };
        const siteUrl = String(body?.siteUrl || process.env.OPENROUTER_SITE_URL || '').trim();
        const siteName = String(body?.siteName || process.env.OPENROUTER_SITE_NAME || 'RetailEX').trim();
        if (siteUrl) headers['HTTP-Referer'] = siteUrl;
        if (siteName) headers['X-Title'] = siteName;

        const upstreamBody: Record<string, unknown> = {
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
        };
        const rf = body?.response_format;
        if (
            rf &&
            typeof rf === 'object' &&
            (rf as { type?: string }).type === 'json_object'
        ) {
            upstreamBody.response_format = { type: 'json_object' };
        }

        const upstream = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(upstreamBody),
        });
        const text = await upstream.text();
        let data: unknown = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = { raw: text };
        }
        if (!upstream.ok) {
            const errObj =
                data && typeof data === 'object'
                    ? (data as { error?: { message?: string } | string }).error
                    : null;
            const errMsg =
                typeof errObj === 'string'
                    ? errObj
                    : errObj && typeof errObj === 'object'
                      ? errObj.message
                      : null;
            return c.json(
                {
                    error: errMsg || `OpenRouter HTTP ${upstream.status}`,
                    detail: data,
                },
                upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502
            );
        }

        const choices =
            data && typeof data === 'object'
                ? (data as { choices?: Array<{ message?: { content?: string } }> }).choices
                : undefined;
        const content = choices?.[0]?.message?.content || '';
        const usage =
            data && typeof data === 'object' ? (data as { usage?: unknown }).usage : undefined;
        const usedModel =
            data && typeof data === 'object' ? (data as { model?: string }).model : model;

        return c.json({
            ok: true,
            content,
            model: usedModel,
            usage,
            // İstemci uyumluluğu: ham OpenAI benzeri gövde
            choices,
        });
    } catch (error: any) {
        console.error('[OpenRouter proxy]', error);
        return c.json({ error: error?.message || String(error) }, 500);
    }
});

app.get('/api/openrouter/health', async (c) => {
    const hasEnvKey = Boolean(String(process.env.OPENROUTER_API_KEY || '').trim());
    return c.json({
        ok: true,
        openRouterProxy: true,
        envKeyConfigured: hasEnvKey,
    });
});

/** Logo REST otomatik senkron — tarayıcı kapalıyken bridge cron */
app.post('/api/logo/autosync/register', async (c) => {
    try {
        const body = await c.req.json();
        const {
            registerLogoServerAutosyncJob,
        } = await import('./logoRestBridgeAutosync');
        const status = registerLogoServerAutosyncJob({
            enabled: Boolean(body?.enabled),
            intervalMinutes: Number(body?.intervalMinutes) || 30,
            pullMode: body?.pullMode === 'full' ? 'full' : 'incremental',
            modules: body?.modules || {},
            logoConfig: body?.logoConfig || {},
            firmNr: String(body?.firmNr || '001'),
            periodNr: String(body?.periodNr || '01'),
            postgrestUrl: body?.postgrestUrl ? String(body.postgrestUrl) : undefined,
            postgrestJwt: body?.postgrestJwt ? String(body.postgrestJwt) : undefined,
            documentTransferDays:
                body?.documentTransferDays != null ? Number(body.documentTransferDays) : undefined,
            lastSyncByModule: body?.lastSyncByModule || {},
            updatedAt: new Date().toISOString(),
        });
        return c.json({
            ok: true,
            status,
            message: status.enabled
                ? 'Logo otomatik senkron köprüde aktif (uygulama kapalı olsa da çalışır).'
                : 'Logo otomatik senkron köprüde kapatıldı.',
        });
    } catch (error: any) {
        console.error('[LogoAutosync register]', error);
        return c.json({ error: error?.message || String(error) }, 500);
    }
});

app.get('/api/logo/autosync/status', async (c) => {
    try {
        const { getLogoBridgeAutosyncStatus } = await import('./logoRestBridgeAutosync');
        return c.json(getLogoBridgeAutosyncStatus());
    } catch (error: any) {
        return c.json({ error: error?.message || String(error) }, 500);
    }
});

app.post('/api/logo/autosync/unregister', async (c) => {
    try {
        const { registerLogoServerAutosyncJob } = await import('./logoRestBridgeAutosync');
        const status = registerLogoServerAutosyncJob({
            enabled: false,
            intervalMinutes: 30,
            pullMode: 'incremental',
            modules: {} as any,
            logoConfig: { baseUrl: '', username: '', password: '', clientId: '', clientSecret: '' },
            firmNr: '001',
            periodNr: '01',
            updatedAt: new Date().toISOString(),
        });
        return c.json({ ok: true, status, message: 'Logo otomatik senkron kapatıldı.' });
    } catch (error: any) {
        return c.json({ error: error?.message || String(error) }, 500);
    }
});

app.post('/api/logo/autosync/run-now', async (c) => {
    try {
        const { runLogoServerAutosyncTick } = await import('./logoRestBridgeAutosync');
        const result = await runLogoServerAutosyncTick();
        return c.json(result, result.ok ? 200 : 500);
    } catch (error: any) {
        return c.json({ ok: false, message: error?.message || String(error) }, 500);
    }
});

/** Dış kur/altın kaynakları — tarayıcı CORS bypass */
app.get('/api/market-rates/proxy', async (c) => {
    const rawUrl = c.req.query('url')?.trim();
    if (!rawUrl) return c.json({ error: 'url parametresi gerekli' }, 400);
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return c.json({ error: 'Geçersiz URL' }, 400);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        return c.json({ error: 'Yalnızca http/https' }, 400);
    }
    const host = parsed.hostname.toLowerCase();
    const allowedHosts = new Set([
        'hatwanexchange.com',
        'www.hatwanexchange.com',
        'salargolds.com',
        'www.salargolds.com',
        'docs.google.com',
        'doc-0s-b4-sheets.googleusercontent.com',
        'api.gold-api.com',
    ]);
    const allowed = [...allowedHosts].some((h) => host === h || host.endsWith(`.${h}`));
    if (!allowed) {
        return c.json({ error: `Host izinli değil: ${host}` }, 403);
    }
    try {
        const res = await fetch(parsed.toString(), {
            method: 'GET',
            headers: {
                'User-Agent': 'RetailEX-MarketRates/1.0',
                Accept: 'text/html,application/json,text/csv,*/*',
            },
        });
        const text = await res.text();
        return c.json({ ok: res.ok, status: res.status, text });
    } catch (error: unknown) {
        const err = error as { message?: string };
        return c.json({ error: err?.message || 'Proxy fetch başarısız' }, 502);
    }
});

type LogoProxyBody = {
    baseUrl?: string;
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    body?: string | null;
    query?: Record<string, string>;
};

async function handleLogoProxyRequest(body: LogoProxyBody) {
    const baseUrl = String(body.baseUrl || '').trim().replace(/\/+$/, '');
    const method = String(body.method || 'GET').toUpperCase();
    const path = String(body.path || '/').trim();
    if (!baseUrl || !baseUrl.startsWith('http')) {
        return { status: 400 as const, json: { error: 'baseUrl gerekli (http/https)' } };
    }
    if (!path.startsWith('/')) {
        return { status: 400 as const, json: { error: 'path / ile başlamalı' } };
    }

    const qs = body.query && typeof body.query === 'object'
        ? '?' + Object.entries(body.query)
            .filter(([, v]) => v != null && String(v) !== '')
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            .join('&')
        : '';
    const url = `${baseUrl}${path}${qs}`;

    const headers: Record<string, string> = {};
    if (body.headers && typeof body.headers === 'object') {
        for (const [k, v] of Object.entries(body.headers)) {
            if (v != null) headers[k] = String(v);
        }
    }

    let upstream: Response;
    try {
        upstream = await fetch(url, {
            method,
            headers,
            body: method === 'GET' || method === 'HEAD' ? undefined : (body.body ?? undefined),
                signal: AbortSignal.timeout(300_000),
        });
    } catch (upstreamErr: unknown) {
        const msg = upstreamErr instanceof Error ? upstreamErr.message : String(upstreamErr);
        console.error('[PG Bridge] Logo upstream fetch failed:', url.replace(/:[^:@]+@/, ':***@'), msg);
        return {
            status: 200 as const,
            json: {
                proxy: {
                    ok: false,
                    status: 0,
                    data: { upstreamError: msg, upstreamUrl: url },
                    text: msg,
                    upstreamUnreachable: true,
                },
            },
        };
    }

    const text = await upstream.text();
    let data: unknown = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        data = text;
    }

    return {
        status: 200 as const,
        json: {
            proxy: {
                ok: upstream.ok,
                status: upstream.status,
                data,
                text,
            },
        },
    };
}

/**
 * Logo Tiger REST API proxy — tarayıcı CORS engelini aşmak için.
 * POST { baseUrl, method, path, headers?, body?, query? }
 */
async function logoProxyRoute(c: { req: { json: () => Promise<unknown> } }) {
    try {
        const body = await c.req.json().catch(() => ({})) as LogoProxyBody;
        const result = await handleLogoProxyRequest(body);
        return c.json(result.json, result.status);
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error('[PG Bridge] Logo proxy error:', msg);
        return c.json({ error: msg }, 500);
    }
}

for (const routePath of LOGO_PROXY_ROUTE_PATHS) {
    app.post(routePath, logoProxyRoute);
}

/**
 * Santral / ara yazılım buraya POST atar. Örnek: { "phone": "905321234567", "name": "..." }
 * Güvenlik: CALLER_ID_PUSH_TOKEN ortam değişkeni tanımlıysa Authorization: Bearer <token> veya ?token=
 */
app.post('/api/caller_id/push', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const bodyTok = typeof body.token === 'string' ? body.token : typeof body.secret === 'string' ? body.secret : undefined;
        if (!callerIdTokenOk(c, bodyTok)) {
            return c.json({ error: 'Unauthorized' }, 401);
        }
        const raw =
            (typeof body.phone === 'string' && body.phone) ||
            (typeof body.telefon === 'string' && body.telefon) ||
            (typeof body.caller === 'string' && body.caller) ||
            (typeof body.caller_number === 'string' && body.caller_number) ||
            (typeof body.callerid === 'string' && body.callerid) ||
            (typeof body.from === 'string' && body.from) ||
            '';
        const phone = String(raw).replace(/\s+/g, '').trim();
        if (!phone) {
            return c.json({ error: 'phone (or alias field) required' }, 400);
        }
        const name =
            (typeof body.name === 'string' && body.name.trim()) ||
            (typeof body.caller_name === 'string' && body.caller_name.trim()) ||
            undefined;
        callerIdLast = { phone, name, receivedAt: new Date().toISOString() };
        return c.json({ ok: true, receivedAt: callerIdLast.receivedAt });
    } catch (error: any) {
        console.error('[Caller ID push]', error);
        return c.json({ error: error?.message || 'push failed' }, 500);
    }
});

/** Son gelen arayan (poll). Aynı token kuralı. */
app.get('/api/caller_id/last', (c) => {
    if (!callerIdTokenOk(c)) {
        return c.json({ error: 'Unauthorized' }, 401);
    }
    if (!callerIdLast) {
        return c.json({});
    }
    return c.json(callerIdLast);
});

/**
 * RetailEX UI eşleşen müşteri detayını telefona aktarır.
 * Android uygulama bu kaydı okuyup kuryeye paylaşır.
 */
app.post('/api/caller_id/customer_context', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const bodyTok = typeof body.token === 'string' ? body.token : undefined;
        if (!callerIdTokenOk(c, bodyTok)) {
            return c.json({ error: 'Unauthorized' }, 401);
        }
        const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
        if (!phone) return c.json({ error: 'phone required' }, 400);
        callerCustomerLast = {
            phone,
            customerName: typeof body.customerName === 'string' ? body.customerName.trim() : undefined,
            address: typeof body.address === 'string' ? body.address.trim() : undefined,
            locationUrl: typeof body.locationUrl === 'string' ? body.locationUrl.trim() : undefined,
            note: typeof body.note === 'string' ? body.note.trim() : undefined,
            updatedAt: new Date().toISOString(),
        };
        return c.json({ ok: true, updatedAt: callerCustomerLast.updatedAt });
    } catch (error: any) {
        return c.json({ error: error?.message || 'customer context push failed' }, 500);
    }
});

app.get('/api/caller_id/customer_last', (c) => {
    if (!callerIdTokenOk(c)) return c.json({ error: 'Unauthorized' }, 401);
    if (!callerCustomerLast) return c.json({});
    return c.json(callerCustomerLast);
});

/** Rongta RLS1000/RLS1100 — doğrudan TCP PLU (RLS1000.exe olmadan). Mağaza LAN'ında çalışır. */
app.post('/api/scale/rongta/test', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const ipAddress = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
        const port = typeof body.port === 'number' ? body.port : undefined;
        if (!ipAddress) return c.json({ error: 'ipAddress gerekli' }, 400);
        const { rongtaTcpTest } = await import('./rongtaTcpNode');
        const result = await rongtaTcpTest(ipAddress, port);
        return c.json(result);
    } catch (error: any) {
        console.error('[Rongta test]', error);
        return c.json({ ok: false, error: error?.message || 'test failed' }, 500);
    }
});

app.post('/api/scale/rongta/send-plu', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const ipAddress = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
        const port = typeof body.port === 'number' ? body.port : undefined;
        const records = Array.isArray(body.records) ? body.records : [];
        if (!ipAddress) return c.json({ success: false, message: 'ipAddress gerekli' }, 400);
        if (!records.length) return c.json({ success: false, message: 'records boş' }, 400);
        const { rongtaTcpSendPlu } = await import('./rongtaTcpNode');
        const result = await rongtaTcpSendPlu(ipAddress, port, records);
        return c.json(result);
    } catch (error: any) {
        console.error('[Rongta send-plu]', error);
        return c.json({
            success: false,
            message: error?.message || 'send-plu failed',
            sentCount: 0,
            failedCount: 0,
        }, 500);
    }
});

app.post('/api/scale/rongta/fetch-sales', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const ipAddress = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
        const port = typeof body.port === 'number' ? body.port : undefined;
        const maxRecords = typeof body.maxRecords === 'number' ? body.maxRecords : undefined;
        const timeoutMs = typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined;
        if (!ipAddress) return c.json({ success: false, message: 'ipAddress gerekli' }, 400);
        const { rongtaTcpFetchSales } = await import('./rongtaTcpNode');
        const result = await rongtaTcpFetchSales(ipAddress, port, { maxRecords, timeoutMs });
        return c.json(result);
    } catch (error: any) {
        console.error('[Rongta fetch-sales]', error);
        return c.json({
            success: false,
            message: error?.message || 'fetch-sales failed',
            count: 0,
            records: [],
        }, 500);
    }
});

/** PLU temizleme — operate=D (açık TCP; SDK clearPludata değil). */
app.post('/api/scale/rongta/clear-plu', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const ipAddress = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
        const port = typeof body.port === 'number' ? body.port : undefined;
        const records = Array.isArray(body.records) ? body.records : [];
        if (!ipAddress) return c.json({ success: false, message: 'ipAddress gerekli' }, 400);
        if (!records.length) return c.json({ success: false, message: 'records boş' }, 400);
        const { rongtaTcpClearPlu } = await import('./rongtaTcpNode');
        const result = await rongtaTcpClearPlu(ipAddress, port, records as any);
        return c.json(result);
    } catch (error: any) {
        console.error('[Rongta clear-plu]', error);
        return c.json({
            success: false,
            message: error?.message || 'clear-plu failed',
            sentCount: 0,
            failedCount: 0,
        }, 500);
    }
});

/** LAN subnet TCP tarama (mobil Expo Go yedek — PC köprüsünden). */
app.post('/api/scale/rongta/lan-scan', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const deviceIp = typeof body.deviceIp === 'string' ? body.deviceIp.trim() : null;
        const hintHost = typeof body.hintHost === 'string' ? body.hintHost.trim() : undefined;
        const timeoutMs = typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined;
        const ports = Array.isArray(body.ports)
            ? body.ports.filter((p): p is number => typeof p === 'number')
            : undefined;
        const { rongtaTcpLanScan } = await import('./rongtaTcpNode');
        const result = await rongtaTcpLanScan({ deviceIp, hintHost, ports, timeoutMs });
        return c.json(result);
    } catch (error: any) {
        console.error('[Rongta lan-scan]', error);
        return c.json({
            success: false,
            message: error?.message || 'lan-scan failed',
            hits: [],
        }, 500);
    }
});

/**
 * Hotkey — açık TCP ASCII’de komut yok; Windows DLL / Android lib_plu gerekir.
 * Tablo istemci tarafından hazırlanır; burada dürüst yanıt.
 */
app.post('/api/scale/rongta/send-hotkeys', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const tables = Array.isArray(body.tables) ? body.tables : [];
        return c.json({
            success: false,
            message:
                'Hotkey gönderimi Windows TeraziRongta (rtscaleDownLoadHotkey) veya Android lib_plu.writeHotkey ister. ' +
                `Açık TCP protokolünde hotkey komutu yok. Tablo paketleri hazır: ${tables.length}.`,
            tables,
        });
    } catch (error: any) {
        return c.json({ success: false, message: error?.message || 'send-hotkeys failed' }, 500);
    }
});

/** Etiket .scr / SYSTEM.CFG — Windows DLL rtscaleDownLoadData. */
app.post('/api/scale/rongta/send-label-template', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const slot = typeof body.slot === 'string' ? body.slot : 'D0';
        return c.json({
            success: false,
            message:
                `Etiket .scr / SYSTEM.CFG / RLS gönderimi Windows TeraziRongta DLL gerektirir (slot ${slot}). ` +
                'Mobilde LabelId PLU senkronuna yazılır; dosya indirme masaüstünden yapılır.',
        });
    } catch (error: any) {
        return c.json({ success: false, message: error?.message || 'send-label failed' }, 500);
    }
});

/** Ağ termal — ham ESC/POS TCP (varsayılan 9100). Mobil pg_bridge köprüsü + DeskApp ile aynı mantık. */
app.post('/api/printer/escpos-tcp', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const hostRaw =
            (typeof body.host === 'string' ? body.host : '') ||
            (typeof body.ipAddress === 'string' ? body.ipAddress : '');
        const host = hostRaw.trim();
        const port = typeof body.port === 'number' ? body.port : undefined;
        const dataB64 = typeof body.dataB64 === 'string' ? body.dataB64.trim() : '';
        if (!host) return c.json({ ok: false, message: 'host / ipAddress gerekli' }, 400);
        if (!dataB64) return c.json({ ok: false, message: 'dataB64 gerekli' }, 400);
        const binary = Buffer.from(dataB64, 'base64');
        if (binary.length === 0) return c.json({ ok: false, message: 'ESC/POS verisi boş' }, 400);
        const { escposTcpSend } = await import('./escposTcpNode');
        const result = await escposTcpSend(host, port, binary);
        return c.json(result, result.ok ? 200 : 502);
    } catch (error: any) {
        console.error('[ESC/POS TCP]', error);
        return c.json({ ok: false, message: error?.message || 'escpos-tcp failed' }, 500);
    }
});

/**
 * Paket servis: Yemeksepeti / Getir / aracı entegratör gibi dış sistemlerden sipariş oluşturma.
 * Güvenlik: DELIVERY_PUSH_TOKEN tanımlıysa Authorization: Bearer veya ?token= veya body.token
 */
app.post('/api/delivery_order/push', async (c) => {
    try {
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const bodyTok = typeof body.token === 'string' ? body.token : undefined;
        if (!deliveryPushTokenOk(c, bodyTok)) {
            return c.json({ error: 'Unauthorized' }, 401);
        }

        const connStr = typeof body.connStr === 'string' ? body.connStr.trim() : '';
        if (!connStr) {
            return c.json({ error: 'connStr gerekli' }, 400);
        }

        const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
        const address = typeof body.address === 'string' ? body.address.trim() : '';
        if (!customerName || !address) {
            return c.json({ error: 'customerName ve address zorunlu' }, 400);
        }

        const firmRaw = body.firmNr ?? body.firm_nr;
        const periodRaw = body.periodNr ?? body.period_nr;
        const firmDigits = String(firmRaw ?? '001').replace(/\D/g, '').slice(0, 3).padStart(3, '0');
        const periodDigits = String(periodRaw ?? '01').replace(/\D/g, '').slice(0, 2).padStart(2, '0');

        const channelRaw = typeof body.channel === 'string' ? body.channel : 'manual';
        const channel = normalizeFoodDeliveryChannel(channelRaw);
        const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
        const externalOrderId = typeof body.externalOrderId === 'string' ? body.externalOrderId.trim() : '';
        const itemsSummary = typeof body.itemsSummary === 'string' ? body.itemsSummary.trim() : '';
        let totalAmount = 0;
        if (typeof body.totalAmount === 'number' && !Number.isNaN(body.totalAmount)) {
            totalAmount = body.totalAmount;
        } else if (typeof body.totalAmount === 'string' && body.totalAmount.trim()) {
            const n = Number(String(body.totalAmount).replace(',', '.'));
            if (!Number.isNaN(n)) totalAmount = n;
        }

        const tableName = `rex_${firmDigits}_${periodDigits}_rest_orders`;
        const qualified = `rest.${tableName}`;

        const pool = getPool(connStr);

        if (externalOrderId) {
            const dup = await pool.query(
                `SELECT id, order_no FROM ${qualified}
                 WHERE status = 'open' AND order_no LIKE 'DLV-%'
                 AND COALESCE(note::json->>'external_order_id','') = $1
                 AND COALESCE(note::json->>'channel','') = $2
                 LIMIT 1`,
                [externalOrderId, channel]
            );
            if (dup.rows?.length) {
                return c.json({
                    ok: true,
                    duplicate: true,
                    id: dup.rows[0].id,
                    orderNo: dup.rows[0].order_no,
                });
            }
        }

        const year = new Date().getFullYear();
        const seqRes = await pool.query(
            `SELECT COUNT(*)::int + 1 AS n FROM ${qualified} WHERE order_no LIKE $1`,
            [`DLV-${year}-%`]
        );
        const seq = String(seqRes.rows[0]?.n ?? 1).padStart(4, '0');
        const orderNo = `DLV-${year}-${seq}`;

        const payRaw = typeof body.expectedPaymentMethod === 'string' ? body.expectedPaymentMethod.trim().toLowerCase() : '';
        const expected_payment_method =
            payRaw === 'card' || payRaw === 'transfer' ? payRaw : 'cash';
        const note = JSON.stringify({
            type: 'delivery',
            customer_name: customerName,
            phone,
            address,
            delivery_status: 'pending',
            channel,
            expected_payment_method,
            ...(externalOrderId ? { external_order_id: externalOrderId } : {}),
            ...(itemsSummary ? { items_summary: itemsSummary } : {}),
        });

        const ins = await pool.query(
            `INSERT INTO ${qualified} (order_no, table_id, waiter, customer_id, status, note, total_amount)
             VALUES ($1, NULL, NULL, NULL, 'open', $2, $3)
             RETURNING id, order_no`,
            [orderNo, note, totalAmount]
        );

        return c.json({
            ok: true,
            id: ins.rows[0]?.id,
            orderNo: ins.rows[0]?.order_no,
        });
    } catch (error: any) {
        console.error('[delivery_order/push]', error);
        return c.json({ error: error?.message || 'push failed' }, 500);
    }
});

/**
 * Tam veritabanı yedeği — köprü iç PostgreSQL (PostgREST ile aynı örnek).
 * Body: { database: "berzin_com", token? }
 */
app.post('/api/pg_dump_internal', async (c) => {
    let tmpFile: string | null = null;
    try {
        const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
        const bodyTok = typeof body.token === 'string' ? body.token : undefined;
        if (!pgDumpTokenOk(c, bodyTok)) {
            return c.json({ error: 'Unauthorized' }, 401);
        }

        const database = typeof body.database === 'string' ? body.database.trim() : '';
        const connStr = resolveInternalDumpConnStr(database);
        if (!connStr) {
            return c.json(
                {
                    error:
                        'İç pg_dump kullanılamıyor: geçersiz veritabanı adı veya PG_DUMP_INTERNAL_URI tanımlı değil. ' +
                        'Docker’da köprüye örn. PG_DUMP_INTERNAL_URI=postgres://postgres:PAROLA@postgres:5432 verin (PostgREST PGRST_DB_URI ile aynı host/port).',
                },
                400
            );
        }

        tmpFile = await runPgDumpToTempFile(connStr);
        return streamTmpSqlFileAsDownload(tmpFile);
    } catch (error: unknown) {
        if (tmpFile) {
            try {
                fs.unlinkSync(tmpFile);
            } catch {
                /* yok */
            }
        }
        const err = error as { message?: string };
        console.error('[PG Bridge pg_dump_internal]', error);
        return c.json({ error: err?.message || 'pg_dump_internal başarısız' }, 500);
    }
});

/**
 * Tam veritabanı yedeği (pg_dump düz SQL). Sunucuda `pg_dump` gerekir.
 * Güvenlik: `PG_DUMP_TOKEN` tanımlıysa Authorization: Bearer, ?token= veya body.token zorunlu.
 */
app.post('/api/pg_dump', async (c) => {
    let tmpFile: string | null = null;
    try {
        const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
        const bodyTok = typeof body.token === 'string' ? body.token : undefined;
        if (!pgDumpTokenOk(c, bodyTok)) {
            return c.json({ error: 'Unauthorized' }, 401);
        }

        const connStr = typeof body.connStr === 'string' ? body.connStr.trim() : '';
        if (!connStr || !connStr.toLowerCase().startsWith('postgresql://')) {
            return c.json({ error: 'postgresql:// ile başlayan connStr gerekli' }, 400);
        }

        tmpFile = await runPgDumpToTempFile(connStr);
        return streamTmpSqlFileAsDownload(tmpFile);
    } catch (error: unknown) {
        if (tmpFile) {
            try {
                fs.unlinkSync(tmpFile);
            } catch {
                /* yok */
            }
        }
        const err = error as { message?: string };
        console.error('[PG Bridge pg_dump]', error);
        return c.json({ error: err?.message || 'pg_dump başarısız' }, 500);
    }
});

async function loadRegistryEticaretSettings(tenantCode: string): Promise<Record<string, unknown>> {
  const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
  const merkez = merkezPgUri();
  if (!merkez || !tenantCode.trim()) return {};
  try {
    const pool = getEticaretPool(merkez);
    const row = await pool.query(
      `SELECT eticaret_settings FROM public.tenant_registry WHERE code = $1 LIMIT 1`,
      [tenantCode.trim().toLowerCase()],
    );
    const s = row.rows[0]?.eticaret_settings;
    return s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** merkez_db.tenant_registry Logo kolonları (idempotent) */
const MERKEZ_LOGO_COLUMNS_DDL = `
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS logo_rest_api_url TEXT;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS logo_firm_nr INTEGER;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS logo_period_nr INTEGER;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS logo_db TEXT;
NOTIFY pgrst, 'reload schema';
`;

async function ensureMerkezLogoColumnsOnPool(pool: {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}): Promise<void> {
  await pool.query(MERKEZ_LOGO_COLUMNS_DDL);
}

/** Entegrasyon: uzak merkez_db’de Logo kolonlarını oluştur */
app.post('/api/merkez/ensure-logo-columns', async (c) => {
  try {
    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) {
      return c.json(
        {
          ok: false,
          error:
            'MERKEZ_PG_URI veya PG_DUMP_INTERNAL_URI tanımlı değil — merkez_db ALTER yapılamadı.',
        },
        503,
      );
    }
    const pool = getEticaretPool(merkez);
    await ensureMerkezLogoColumnsOnPool(pool);
    return c.json({ ok: true, database: 'merkez_db' });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[PG Bridge] ensure-logo-columns:', error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/**
 * Entegrasyon: Logo ERP alanlarını tenant_registry’ye yazar.
 * Eksik kolon varsa önce ALTER.
 */
app.patch('/api/merkez/tenant-logo', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = String(body.code || '').trim().toLowerCase();
    if (!code) return c.json({ ok: false, error: 'code zorunlu' }, 400);

    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) {
      return c.json(
        {
          ok: false,
          error:
            'MERKEZ_PG_URI veya PG_DUMP_INTERNAL_URI tanımlı değil — merkez_db yazılamadı.',
        },
        503,
      );
    }

    const pool = getEticaretPool(merkez);
    await ensureMerkezLogoColumnsOnPool(pool);

    const logoUrl =
      body.logo_rest_api_url != null ? String(body.logo_rest_api_url).trim() : null;
    const firmRaw = body.logo_firm_nr;
    const periodRaw = body.logo_period_nr;
    const logoDb = body.logo_db != null ? String(body.logo_db).trim() : null;
    const firmNr =
      firmRaw != null && firmRaw !== '' && Number(firmRaw) > 0 ? Math.floor(Number(firmRaw)) : null;
    const periodNr =
      periodRaw != null && periodRaw !== '' && Number(periodRaw) > 0
        ? Math.floor(Number(periodRaw))
        : null;

    const result = await pool.query(
      `UPDATE public.tenant_registry SET
         logo_rest_api_url = COALESCE(NULLIF($2, ''), logo_rest_api_url),
         logo_firm_nr = COALESCE($3, logo_firm_nr),
         logo_period_nr = COALESCE($4, logo_period_nr),
         logo_db = COALESCE(NULLIF($5, ''), logo_db),
         updated_at = now()
       WHERE lower(code) = $1
       RETURNING code, logo_rest_api_url, logo_firm_nr, logo_period_nr, logo_db`,
      [code, logoUrl || '', firmNr, periodNr, logoDb || ''],
    );

    if (!result.rowCount) {
      return c.json({ ok: false, error: `tenant_registry satırı bulunamadı: ${code}` }, 404);
    }

    return c.json({ ok: true, row: result.rows[0] });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[PG Bridge] tenant-logo:', error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/** EXFIN Insight: lisans / API URL kolonları + register RPC (idempotent) */
const MERKEZ_EXFIN_COLUMNS_DDL = `
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS exfin_api_url TEXT;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS insight_api_url TEXT;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS license_expiry TIMESTAMPTZ;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS max_users INTEGER DEFAULT 5;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS firm_locked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS default_logo_username TEXT;

CREATE TABLE IF NOT EXISTS public.exfin_provision_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  register_token TEXT NOT NULL,
  default_max_users INT NOT NULL DEFAULT 5,
  default_license_days INT NOT NULL DEFAULT 365,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.exfin_provision_config (id, register_token, default_max_users, default_license_days)
VALUES (1, 'exfin-insight-register-v1', 5, 365)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.register_exfin_insight_tenant(
  p_code TEXT,
  p_display_name TEXT,
  p_exfin_api_url TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_register_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_code TEXT;
  v_name TEXT;
  v_cfg public.exfin_provision_config%ROWTYPE;
  v_row public.tenant_registry%ROWTYPE;
BEGIN
  v_code := lower(trim(both FROM coalesce(p_code, '')));
  v_code := regexp_replace(v_code, '[^a-z0-9_.-]', '', 'g');
  v_name := trim(both FROM coalesce(p_display_name, ''));
  IF length(v_code) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'code_invalid', 'message', 'Firma kodu gecersiz');
  END IF;
  IF length(v_name) < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required', 'message', 'Firma adi zorunlu');
  END IF;
  SELECT * INTO v_cfg FROM public.exfin_provision_config WHERE id = 1;
  IF NOT FOUND OR length(trim(v_cfg.register_token)) < 4 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'config_missing', 'message', 'exfin_provision_config yok');
  END IF;
  IF coalesce(p_register_token, '') <> v_cfg.register_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'token_invalid', 'message', 'Kayit anahtari hatali');
  END IF;
  SELECT * INTO v_row FROM public.tenant_registry WHERE lower(code) = v_code LIMIT 1;
  IF FOUND THEN
    IF (v_row.exfin_api_url IS NULL OR length(trim(v_row.exfin_api_url)) = 0)
       AND p_exfin_api_url IS NOT NULL AND length(trim(p_exfin_api_url)) > 0 THEN
      UPDATE public.tenant_registry
      SET exfin_api_url = trim(p_exfin_api_url),
          insight_api_url = COALESCE(insight_api_url, trim(p_exfin_api_url)),
          firm_locked = true,
          updated_at = now()
      WHERE id = v_row.id
      RETURNING * INTO v_row;
    ELSE
      UPDATE public.tenant_registry SET firm_locked = true, updated_at = now()
      WHERE id = v_row.id AND firm_locked IS DISTINCT FROM true
      RETURNING * INTO v_row;
      IF NOT FOUND THEN
        SELECT * INTO v_row FROM public.tenant_registry WHERE lower(code) = v_code LIMIT 1;
      END IF;
    END IF;
    RETURN jsonb_build_object(
      'ok', true, 'created', false, 'already_exists', true,
      'message', 'Zaten kayitli — firma adi/kodu kilitli',
      'id', v_row.id, 'code', v_row.code, 'display_name', v_row.display_name,
      'is_active', v_row.is_active,
      'max_users', COALESCE(v_row.max_users, v_cfg.default_max_users),
      'license_expiry', v_row.license_expiry,
      'exfin_api_url', v_row.exfin_api_url
    );
  END IF;
  INSERT INTO public.tenant_registry (
    code, display_name, module, connection_provider, database_name, notes, is_active,
    max_users, license_expiry, exfin_api_url, insight_api_url, firm_locked, default_logo_username
  ) VALUES (
    v_code, v_name, 'all', 'rest_api', v_code,
    COALESCE(NULLIF(trim(p_notes), ''), 'EXFIN Insight Setup'), true,
    v_cfg.default_max_users,
    now() + make_interval(days => v_cfg.default_license_days),
    NULLIF(trim(p_exfin_api_url), ''), NULLIF(trim(p_exfin_api_url), ''),
    true, 'ADMIN'
  ) RETURNING * INTO v_row;
  RETURN jsonb_build_object(
    'ok', true, 'created', true, 'already_exists', false,
    'message', 'Merkeze kaydedildi',
    'id', v_row.id, 'code', v_row.code, 'display_name', v_row.display_name,
    'is_active', v_row.is_active,
    'max_users', COALESCE(v_row.max_users, v_cfg.default_max_users),
    'license_expiry', v_row.license_expiry,
    'exfin_api_url', v_row.exfin_api_url
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.register_exfin_insight_tenant(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_exfin_insight_tenant(TEXT, TEXT, TEXT, TEXT, TEXT)
  TO anon, authenticated, authenticator, service_role;

CREATE TABLE IF NOT EXISTS public.tenant_logo_secrets (
  code TEXT PRIMARY KEY,
  logo_username TEXT,
  logo_password_encrypted TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.tenant_logo_secrets FROM PUBLIC;

NOTIFY pgrst, 'reload schema';
`;

async function ensureMerkezApiKeyTableOnPool(pool: {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}): Promise<void> {
  await pool.query(`
CREATE TABLE IF NOT EXISTS public.tenant_exfin_api_secrets (
  code TEXT PRIMARY KEY,
  api_key TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.tenant_exfin_api_secrets FROM PUBLIC;
`);
  try {
    await pool.query('REVOKE ALL ON TABLE public.tenant_exfin_api_secrets FROM anon');
  } catch {
    // rol yoksa
  }
  try {
    await pool.query('REVOKE ALL ON TABLE public.tenant_exfin_api_secrets FROM authenticated');
  } catch {
    // rol yoksa
  }
}

async function ensureMerkezExfinColumnsOnPool(pool: {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}): Promise<void> {
  await pool.query(MERKEZ_EXFIN_COLUMNS_DDL);
  try {
    await pool.query('REVOKE ALL ON TABLE public.tenant_logo_secrets FROM anon');
  } catch {
    // rol yoksa GRANT zaten verilmedi
  }
  try {
    await pool.query('REVOKE ALL ON TABLE public.tenant_logo_secrets FROM authenticated');
  } catch {
    // rol yoksa GRANT zaten verilmedi
  }
}

function merkezNormCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '');
}

function logoSecretKeyMaterial(registerToken: string): Buffer {
  const envKey = String(process.env.MERKEZ_LOGO_SECRET_KEY || '').trim();
  const material = envKey.length >= 8 ? envKey : `exfin-logo-secrets:${registerToken}`;
  return createHash('sha256').update(material, 'utf8').digest();
}

function encryptLogoSecret(plain: string, registerToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', logoSecretKeyMaterial(registerToken), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${Buffer.concat([iv, tag, enc]).toString('base64')}`;
}

function decryptLogoSecret(blob: string, registerToken: string): string {
  const raw = String(blob || '');
  if (!raw.startsWith('v1:')) return '';
  const buf = Buffer.from(raw.slice(3), 'base64');
  if (buf.length < 29) return '';
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', logoSecretKeyMaterial(registerToken), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function tokensMatch(given: string, expected: string): boolean {
  const a = Buffer.from(String(given || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readMerkezRegisterToken(pool: {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ register_token?: string }> }>;
}): Promise<string> {
  const cfg = await pool.query(
    `SELECT register_token FROM public.exfin_provision_config WHERE id = 1 LIMIT 1`,
  );
  return String(cfg.rows[0]?.register_token || '').trim();
}

async function requireMerkezRegisterAuth(
  pool: {
    query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ register_token?: string }> }>;
  },
  token: unknown,
): Promise<{ ok: true; token: string } | { ok: false; status: 401 | 503; error: string }> {
  const expected = await readMerkezRegisterToken(pool);
  if (expected.length < 4) {
    return { ok: false, status: 503, error: 'exfin_provision_config.register_token yok' };
  }
  if (!tokensMatch(String(token || ''), expected)) {
    return { ok: false, status: 401, error: 'Kayit anahtari hatali' };
  }
  return { ok: true, token: expected };
}

app.post('/api/merkez/ensure-exfin-columns', async (c) => {
  try {
    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) {
      return c.json(
        {
          ok: false,
          error:
            'MERKEZ_PG_URI veya PG_DUMP_INTERNAL_URI tanımlı değil — merkez_db ALTER yapılamadı.',
        },
        503,
      );
    }
    const pool = getEticaretPool(merkez);
    await ensureMerkezExfinColumnsOnPool(pool);
    return c.json({ ok: true, database: 'merkez_db' });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[PG Bridge] ensure-exfin-columns:', error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/**
 * EXFIN Insight Setup: tenant_registry upsert.
 * - Yeni satır: code/display_name + varsayılan lisans; firm_locked=true
 * - Mevcut + firm_locked: code/display_name dokunulmaz; yalnızca API/lisans okuma alanları güncellenir
 * - Lisans alanları (license_expiry, max_users): yalnızca merkezde boşsa ilk yazımda set
 */
app.post('/api/merkez/tenant-upsert', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = String(body.code || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '');
    const displayName = String(body.display_name || body.firm_name || '').trim();
    if (!code || code.length < 2) {
      return c.json({ ok: false, error: 'code zorunlu (min 2)' }, 400);
    }
    if (!displayName) {
      return c.json({ ok: false, error: 'display_name zorunlu' }, 400);
    }

    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) {
      return c.json(
        {
          ok: false,
          error:
            'MERKEZ_PG_URI veya PG_DUMP_INTERNAL_URI tanımlı değil — merkez_db yazılamadı.',
        },
        503,
      );
    }

    const pool = getEticaretPool(merkez);
    await ensureMerkezLogoColumnsOnPool(pool);
    await ensureMerkezExfinColumnsOnPool(pool);

    const exfinApiUrl =
      body.exfin_api_url != null ? String(body.exfin_api_url).trim().replace(/\/+$/, '') : '';
    const logoFirmNrRaw = body.logo_firm_nr;
    const logoPeriodNrRaw = body.logo_period_nr;
    const logoDb = body.logo_db != null ? String(body.logo_db).trim() : '';
    const logoRest =
      body.logo_rest_api_url != null ? String(body.logo_rest_api_url).trim() : '';
    const defaultLogoUser =
      body.default_logo_username != null
        ? String(body.default_logo_username).trim()
        : 'ADMIN';
    const notes = body.notes != null ? String(body.notes).trim() : 'EXFIN Insight';
    const module = 'all';
    const databaseName = code;

    let licenseExpiry: string | null = null;
    if (body.license_expiry != null && String(body.license_expiry).trim()) {
      licenseExpiry = String(body.license_expiry).trim().slice(0, 10);
    } else {
      const d = new Date();
      d.setFullYear(d.getFullYear() + 1);
      licenseExpiry = d.toISOString().slice(0, 10);
    }
    let maxUsers = 5;
    if (body.max_users != null && Number(body.max_users) > 0) {
      maxUsers = Math.min(10000, Math.floor(Number(body.max_users)));
    }
    const firmNr =
      logoFirmNrRaw != null && logoFirmNrRaw !== '' && Number(logoFirmNrRaw) > 0
        ? Math.floor(Number(logoFirmNrRaw))
        : null;
    const periodNr =
      logoPeriodNrRaw != null && logoPeriodNrRaw !== '' && Number(logoPeriodNrRaw) > 0
        ? Math.floor(Number(logoPeriodNrRaw))
        : null;

    const existing = await pool.query(
      `SELECT code, display_name, firm_locked, license_expiry, max_users, exfin_api_url,
              default_logo_username
       FROM public.tenant_registry WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );

    if (existing.rowCount && existing.rows[0]) {
      const row = existing.rows[0] as {
        display_name: string;
        firm_locked: boolean;
        license_expiry: string | null;
        max_users: number | null;
        exfin_api_url: string | null;
        default_logo_username: string | null;
      };
      if (row.firm_locked) {
        const requestedName = displayName;
        if (
          requestedName &&
          requestedName.toLocaleLowerCase('tr-TR') !==
            String(row.display_name || '').toLocaleLowerCase('tr-TR')
        ) {
          return c.json(
            {
              ok: false,
              locked: true,
              error:
                'Firma adı/kodu kilitli — merkezde değiştirilemez. Lisans alanları merkezden yönetilir.',
              row,
            },
            409,
          );
        }
      }

      const result = await pool.query(
        `UPDATE public.tenant_registry SET
           exfin_api_url = COALESCE(NULLIF($2, ''), exfin_api_url),
           logo_rest_api_url = COALESCE(NULLIF($3, ''), logo_rest_api_url),
           logo_firm_nr = COALESCE($4::int, logo_firm_nr),
           logo_period_nr = COALESCE($5::int, logo_period_nr),
           logo_db = COALESCE(NULLIF($6, ''), logo_db),
           default_logo_username = COALESCE(NULLIF($7, ''), default_logo_username),
           license_expiry = COALESCE(license_expiry, $8::date),
           max_users = COALESCE(max_users, $9::int),
           firm_locked = true,
           notes = COALESCE(NULLIF(notes, ''), $10),
           updated_at = now()
         WHERE lower(code) = $1
         RETURNING code, display_name, module, database_name, exfin_api_url,
                   license_expiry, max_users, firm_locked, default_logo_username,
                   logo_firm_nr, logo_period_nr, logo_db, is_active`,
        [
          code,
          exfinApiUrl,
          logoRest,
          firmNr,
          periodNr,
          logoDb,
          defaultLogoUser,
          licenseExpiry,
          maxUsers,
          notes,
        ],
      );
      return c.json({
        ok: true,
        created: false,
        locked: true,
        row: result.rows[0],
      });
    }

    const inserted = await pool.query(
      `INSERT INTO public.tenant_registry (
         code, display_name, module, database_name, connection_provider,
         exfin_api_url, logo_rest_api_url, logo_firm_nr, logo_period_nr, logo_db,
         license_expiry, max_users, firm_locked, default_logo_username, notes, is_active
       ) VALUES (
         $1, $2, $3, $4, 'rest_api',
         NULLIF($5, ''), NULLIF($6, ''), $7, $8, NULLIF($9, ''),
         $10::date, $11::int, true, NULLIF($12, ''), $13, true
       )
       RETURNING code, display_name, module, database_name, exfin_api_url,
                 license_expiry, max_users, firm_locked, default_logo_username,
                 logo_firm_nr, logo_period_nr, logo_db, is_active`,
      [
        code,
        displayName,
        module,
        databaseName,
        exfinApiUrl,
        logoRest,
        firmNr,
        periodNr,
        logoDb,
        licenseExpiry,
        maxUsers,
        defaultLogoUser,
        notes,
      ],
    );

    return c.json({ ok: true, created: true, locked: true, row: inserted.rows[0] });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[PG Bridge] tenant-upsert:', error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/** Merkez satırını oku (lisans / kilit — PostgREST anon SELECT yetmezse bridge) */
app.get('/api/merkez/tenant-get', async (c) => {
  try {
    const code = String(c.req.query('code') || '')
      .trim()
      .toLowerCase();
    if (!code) return c.json({ ok: false, error: 'code zorunlu' }, 400);
    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) {
      return c.json({ ok: false, error: 'MERKEZ_PG_URI yok' }, 503);
    }
    const pool = getEticaretPool(merkez);
    await ensureMerkezExfinColumnsOnPool(pool);
    const result = await pool.query(
      `SELECT code, display_name, module, database_name, exfin_api_url, rest_base_url,
              logo_rest_api_url, logo_firm_nr, logo_period_nr, logo_db,
              license_expiry, max_users, firm_locked, default_logo_username,
              notes, is_active
       FROM public.tenant_registry WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    if (!result.rowCount) {
      return c.json({ ok: false, error: 'not_found' }, 404);
    }
    return c.json({ ok: true, row: result.rows[0] });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/**
 * Logo servis hesabı sırları — kayıt anahtarı zorunlu.
 * tenant-get / PostgREST anon bu şifreyi dönmez.
 */
app.post('/api/merkez/tenant-logo-secrets', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = merkezNormCode(body.code);
    if (code.length < 2) return c.json({ ok: false, error: 'code zorunlu' }, 400);

    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) return c.json({ ok: false, error: 'MERKEZ_PG_URI yok' }, 503);

    const pool = getEticaretPool(merkez);
    await ensureMerkezLogoColumnsOnPool(pool);
    await ensureMerkezExfinColumnsOnPool(pool);

    const auth = await requireMerkezRegisterAuth(pool, body.register_token);
    if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

    const tenant = await pool.query(
      `SELECT code, default_logo_username, logo_firm_nr, logo_period_nr, logo_db, logo_rest_api_url
       FROM public.tenant_registry WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    if (!tenant.rowCount) return c.json({ ok: false, error: 'not_found' }, 404);

    const secret = await pool.query(
      `SELECT logo_username, logo_password_encrypted
       FROM public.tenant_logo_secrets WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    const row = tenant.rows[0] as {
      code: string;
      default_logo_username: string | null;
      logo_firm_nr: number | null;
      logo_period_nr: number | null;
      logo_db: string | null;
      logo_rest_api_url: string | null;
    };
    const sec = (secret.rows[0] || {}) as {
      logo_username?: string | null;
      logo_password_encrypted?: string | null;
    };
    let password = '';
    if (sec.logo_password_encrypted) {
      try {
        password = decryptLogoSecret(String(sec.logo_password_encrypted), auth.token);
      } catch {
        return c.json({ ok: false, error: 'logo_secret_decrypt_failed' }, 500);
      }
    }
    return c.json({
      ok: true,
      row: {
        code: row.code,
        logo_username: String(sec.logo_username || row.default_logo_username || '').trim() || null,
        logo_password: password || null,
        has_password: Boolean(password),
        logo_firm_nr: row.logo_firm_nr,
        logo_period_nr: row.logo_period_nr,
        logo_db: row.logo_db,
        logo_rest_api_url: row.logo_rest_api_url,
      },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[PG Bridge] tenant-logo-secrets:', error instanceof Error ? error.name : 'error');
    return c.json({ ok: false, error: msg }, 500);
  }
});

/** Host API_KEY — kayıt anahtarı zorunlu. Değer loglanmaz. */
app.post('/api/merkez/tenant-api-key', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = merkezNormCode(body.code);
    if (code.length < 2) return c.json({ ok: false, error: 'code zorunlu' }, 400);

    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) return c.json({ ok: false, error: 'MERKEZ_PG_URI yok' }, 503);

    const pool = getEticaretPool(merkez);
    await ensureMerkezApiKeyTableOnPool(pool);
    const auth = await requireMerkezRegisterAuth(pool, body.register_token);
    if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

    const tenant = await pool.query(
      `SELECT code FROM public.tenant_registry WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    if (!tenant.rowCount) return c.json({ ok: false, error: 'not_found' }, 404);

    const secret = await pool.query(
      `SELECT api_key FROM public.tenant_exfin_api_secrets WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    const apiKey = String((secret.rows[0] as { api_key?: string } | undefined)?.api_key || '').trim();
    if (apiKey.length < 16) {
      return c.json({ ok: true, code, has_key: false });
    }
    return c.json({ ok: true, code, has_key: true, api_key: apiKey });
  } catch (error: unknown) {
    console.error('[PG Bridge] tenant-api-key:', error instanceof Error ? error.name : 'error');
    const msg = error instanceof Error ? error.message : String(error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/** Host API_KEY merkeze yaz. Değer loglanmaz. */
app.post('/api/merkez/tenant-api-key-upsert', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = merkezNormCode(body.code);
    const apiKey = String(body.api_key || '').trim();
    if (code.length < 2) return c.json({ ok: false, error: 'code zorunlu' }, 400);
    if (apiKey.length < 16) return c.json({ ok: false, error: 'api_key_invalid' }, 400);

    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) return c.json({ ok: false, error: 'MERKEZ_PG_URI yok' }, 503);

    const pool = getEticaretPool(merkez);
    await ensureMerkezApiKeyTableOnPool(pool);
    const auth = await requireMerkezRegisterAuth(pool, body.register_token);
    if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

    const tenant = await pool.query(
      `SELECT code FROM public.tenant_registry WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    if (!tenant.rowCount) return c.json({ ok: false, error: 'not_found' }, 404);

    await pool.query(
      `INSERT INTO public.tenant_exfin_api_secrets (code, api_key, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (code) DO UPDATE SET api_key = EXCLUDED.api_key, updated_at = now()`,
      [code, apiKey],
    );
    return c.json({ ok: true, code, has_key: true });
  } catch (error: unknown) {
    console.error('[PG Bridge] tenant-api-key-upsert:', error instanceof Error ? error.name : 'error');
    const msg = error instanceof Error ? error.message : String(error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

/** Logo servis hesabını merkeze yaz (şifre loglanmaz). */
app.post('/api/merkez/tenant-logo-secrets-upsert', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = merkezNormCode(body.code);
    if (code.length < 2) return c.json({ ok: false, error: 'code zorunlu' }, 400);

    const { merkezPgUri } = await import('../../eticaret/core/server/tenantDbResolve');
    const merkez = merkezPgUri();
    if (!merkez) return c.json({ ok: false, error: 'MERKEZ_PG_URI yok' }, 503);

    const pool = getEticaretPool(merkez);
    await ensureMerkezLogoColumnsOnPool(pool);
    await ensureMerkezExfinColumnsOnPool(pool);

    const auth = await requireMerkezRegisterAuth(pool, body.register_token);
    if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

    const exists = await pool.query(
      `SELECT code FROM public.tenant_registry WHERE lower(code) = $1 LIMIT 1`,
      [code],
    );
    if (!exists.rowCount) return c.json({ ok: false, error: 'not_found' }, 404);

    const username =
      body.logo_username != null ? String(body.logo_username).trim() : '';
    const password =
      body.logo_password != null ? String(body.logo_password) : '';
    const logoDb = body.logo_db != null ? String(body.logo_db).trim() : '';
    const logoRest =
      body.logo_rest_api_url != null ? String(body.logo_rest_api_url).trim() : '';
    const firmNr =
      body.logo_firm_nr != null && body.logo_firm_nr !== '' && Number(body.logo_firm_nr) > 0
        ? Math.floor(Number(body.logo_firm_nr))
        : null;
    const periodNr =
      body.logo_period_nr != null &&
      body.logo_period_nr !== '' &&
      Number(body.logo_period_nr) > 0
        ? Math.floor(Number(body.logo_period_nr))
        : null;

    await pool.query(
      `UPDATE public.tenant_registry SET
         default_logo_username = COALESCE(NULLIF($2, ''), default_logo_username),
         logo_firm_nr = COALESCE($3::int, logo_firm_nr),
         logo_period_nr = COALESCE($4::int, logo_period_nr),
         logo_db = COALESCE(NULLIF($5, ''), logo_db),
         logo_rest_api_url = COALESCE(NULLIF($6, ''), logo_rest_api_url),
         updated_at = now()
       WHERE lower(code) = $1`,
      [code, username, firmNr, periodNr, logoDb, logoRest],
    );

    const enc = password ? encryptLogoSecret(password, auth.token) : '';
    await pool.query(
      `INSERT INTO public.tenant_logo_secrets (code, logo_username, logo_password_encrypted, updated_at)
       VALUES ($1, NULLIF($2, ''), NULLIF($3, ''), now())
       ON CONFLICT (code) DO UPDATE SET
         logo_username = COALESCE(NULLIF(EXCLUDED.logo_username, ''), tenant_logo_secrets.logo_username),
         logo_password_encrypted = CASE
           WHEN EXCLUDED.logo_password_encrypted IS NULL OR EXCLUDED.logo_password_encrypted = ''
           THEN tenant_logo_secrets.logo_password_encrypted
           ELSE EXCLUDED.logo_password_encrypted
         END,
         updated_at = now()`,
      [code, username, enc],
    );

    return c.json({
      ok: true,
      row: {
        code,
        logo_username: username || null,
        has_password: Boolean(password) || undefined,
      },
    });
  } catch (error: unknown) {
    console.error('[PG Bridge] tenant-logo-secrets-upsert:', error instanceof Error ? error.name : 'error');
    const msg = error instanceof Error ? error.message : String(error);
    return c.json({ ok: false, error: msg }, 500);
  }
});

function mergeSettingsLayers(
  ...layers: Array<Record<string, unknown>>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const layer of layers) {
    Object.assign(out, layer);
  }
  return out;
}

function buildStorefrontPayload(settings: Record<string, unknown>, tenant: string) {
  const list = Array.isArray(settings.paymentProviders) ? settings.paymentProviders : [];
  const providers = (list as Array<{ id?: string; enabled?: boolean; label?: string }>)
    .filter((p) => p.enabled)
    .map((p) => ({ id: String(p.id), label: String(p.label || p.id) }));
  const demoMode = Boolean(settings.demoMode);
  const catalogTenantCode =
    demoMode && settings.demoTenantCode
      ? String(settings.demoTenantCode).trim().toLowerCase()
      : tenant;
  return {
    ...settings,
    enabled: settings.enabled !== false,
    demoMode,
    storeTitle: String(settings.storeTitle || ''),
    announcementText: String(settings.announcementText || ''),
    activeThemeId: String(settings.activeThemeId || 'ella'),
    activeVariantId: String(settings.activeVariantId || 'ella-classic'),
    defaultPaymentProvider: settings.defaultPaymentProvider || null,
    providers,
    catalogTenantCode,
    banners: Array.isArray(settings.banners) ? settings.banners : [],
    sliders: Array.isArray(settings.sliders) ? settings.sliders : [],
    campaigns: Array.isArray(settings.campaigns) ? settings.campaigns : [],
    featuredProducts: Array.isArray(settings.featuredProducts) ? settings.featuredProducts : [],
    menuItems: Array.isArray(settings.menuItems) ? settings.menuItems : [],
    footerLinks: Array.isArray(settings.footerLinks) ? settings.footerLinks : [],
    staticPages: Array.isArray(settings.staticPages) ? settings.staticPages : [],
    logoUrl: settings.logoUrl ? String(settings.logoUrl) : '',
    seoTitle: settings.seoTitle ? String(settings.seoTitle) : '',
    productSectionTitle: settings.productSectionTitle ? String(settings.productSectionTitle) : 'Ürünler',
    footerCopyright: settings.footerCopyright ? String(settings.footerCopyright) : '',
    storefrontFeatures:
      settings.storefrontFeatures && typeof settings.storefrontFeatures === 'object'
        ? settings.storefrontFeatures
        : {},
    freeShippingThreshold: Number(settings.freeShippingThreshold) || 500,
    searchSuggestions: Array.isArray(settings.searchSuggestions) ? settings.searchSuggestions : [],
    lookbookScenes: Array.isArray(settings.lookbookScenes) ? settings.lookbookScenes : [],
    askExpertEmail: settings.askExpertEmail ? String(settings.askExpertEmail) : '',
    gdprCookieText: settings.gdprCookieText ? String(settings.gdprCookieText) : '',
    catalogFirmNr: settings.catalogFirmNr ? String(settings.catalogFirmNr).trim() : '',
    seoDescription: settings.seoDescription ? String(settings.seoDescription) : '',
    faviconUrl: settings.faviconUrl ? String(settings.faviconUrl) : '',
    socialLinks: Array.isArray(settings.socialLinks) ? settings.socialLinks : [],
    contactInfo: settings.contactInfo && typeof settings.contactInfo === 'object' ? settings.contactInfo : {},
    newsletter: settings.newsletter && typeof settings.newsletter === 'object' ? settings.newsletter : {},
    beforeYouLeave:
      settings.beforeYouLeave && typeof settings.beforeYouLeave === 'object' ? settings.beforeYouLeave : {},
    recentSales: settings.recentSales && typeof settings.recentSales === 'object' ? settings.recentSales : {},
    themeBranding:
      settings.themeBranding && typeof settings.themeBranding === 'object' ? settings.themeBranding : {},
    layout: settings.layout && typeof settings.layout === 'object' ? settings.layout : {},
    homepageSections: Array.isArray(settings.homepageSections) ? settings.homepageSections : [],
  };
}

function mapProductRow(row: Record<string, unknown>, currency: string) {
  const id = String(row.id ?? row.code ?? '').trim();
  const name = String(row.name ?? '').trim();
  if (!id || !name) return null;
  if (row.is_active === false) return null;
  const price = Number(row.price || 0) || 0;
  return {
    id,
    code: String(row.code || row.barcode || id),
    name,
    price,
    currency: String(row.currency || currency || 'TRY'),
    imageUrl: String(row.image_url_cdn || row.image_url || '').trim() || null,
    vendor: String(row.brand || 'RetailEX').trim(),
    inStock: Number(row.stock ?? 0) > 0,
  };
}

async function queryTenantProducts(
  connStr: string,
  options: { limit?: number; search?: string; code?: string; catalogFirmNr?: string },
): Promise<{ products: Record<string, unknown>[]; currency: string; firmNr: string }> {
  const pool = getEticaretPool(connStr);
  const firm = options.catalogFirmNr?.trim()
    ? options.catalogFirmNr.trim().padStart(3, '0').slice(0, 10)
    : await resolveCatalogFirmNr(connStr);
  const currencyRow = await pool.query(
    `SELECT default_currency FROM public.system_settings WHERE id = 1 LIMIT 1`,
  );
  const currency = String(currencyRow.rows[0]?.default_currency || 'TRY');
  const limit = Math.min(100, Math.max(1, options.limit ?? 24));
  const firms = options.catalogFirmNr?.trim() ? [firm] : firmNrCandidates(firm);

  for (const f of firms) {
    const table = `rex_${f}_products`;
    const params: unknown[] = [];
    let sql = `SELECT id, code, barcode, name, price, image_url, image_url_cdn, brand, currency, stock, is_active
               FROM public.${table.replace(/[^a-z0-9_]/gi, '')}
               WHERE is_active = true`;
    if (options.code) {
      params.push(options.code);
      sql += ` AND (code = $${params.length} OR barcode = $${params.length})`;
    } else if (options.search?.trim()) {
      const term = `%${options.search.trim()}%`;
      params.push(term, term, term);
      sql += ` AND (name ILIKE $${params.length - 2} OR code ILIKE $${params.length - 1} OR barcode ILIKE $${params.length})`;
    }
    params.push(limit);
    sql += ` ORDER BY code ASC LIMIT $${params.length}`;
    try {
      const result = await pool.query(sql, params);
      const products = result.rows
        .map((r) => mapProductRow(r as Record<string, unknown>, currency))
        .filter(Boolean) as Record<string, unknown>[];
      if (products.length || options.code) return { products, currency, firmNr: firm };
    } catch {
      /* tablo yoksa sonraki firmayı dene */
    }
  }
  return { products: [], currency, firmNr: firm };
}

app.put('/api/eticaret/settings', async (c) => {
  try {
    const body = (await c.req.json()) as { tenant_code?: string; settings?: Record<string, unknown> };
    const tenant = String(body.tenant_code || '').trim().toLowerCase();
    const settings = body.settings;
    if (!tenant || !settings || typeof settings !== 'object') {
      return c.json({ error: 'tenant_code ve settings gerekli' }, 400);
    }
    const connStr = await resolveEticaretConnStrAsync(tenant);
    if (!connStr) return c.json({ error: 'Server veritabanı çözülemedi' }, 400);
    await saveEticaretSettingsToPg(connStr, settings);
    return c.json({ ok: true });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return c.json({ ok: false, error: err?.message || 'settings save failed' }, 500);
  }
});

app.get('/api/eticaret/firms', async (c) => {
  try {
    const tenant = c.req.query('tenant')?.trim().toLowerCase() || '';
    if (!tenant) return c.json({ firms: [], primaryFirmNr: '001' });
    const connStr = await resolveEticaretConnStrAsync(tenant, c.req.query('database') || undefined);
    if (!connStr) return c.json({ firms: [], primaryFirmNr: '001' });
    const [firms, primaryFirmNr] = await Promise.all([
      fetchTenantFirmsFromPg(connStr),
      fetchFirmNrFromPg(connStr),
    ]);
    return c.json({ firms, primaryFirmNr });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return c.json({ firms: [], primaryFirmNr: '001', error: err?.message }, 500);
  }
});

app.get('/api/eticaret/tenants', async (c) => {
  try {
    const rows = await fetchRetailTenantsFromMerkezPg();
    return c.json({ tenants: rows });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return c.json({ tenants: [], error: err?.message }, 500);
  }
});

app.get('/api/eticaret/catalog', async (c) => {
  try {
    const tenant = c.req.query('tenant')?.trim().toLowerCase() || '';
    const limit = Number(c.req.query('limit') || 24);
    const search = c.req.query('search') || '';
    const connStr = await resolveEticaretConnStrAsync(tenant, c.req.query('database') || undefined);
    if (!connStr) return c.json({ products: [], currency: 'TRY', demo: true });

    const settings = await loadEticaretSettingsFromPg(connStr);
    const registry = await loadRegistryEticaretSettings(tenant);
    const merged = mergeSettingsLayers(registry, settings);
    const demoMode = Boolean(merged.demoMode);
    const catalogTenant = tenant;
    const catalogFirmNr =
      c.req.query('catalog_firm_nr')?.trim() ||
      (merged.catalogFirmNr ? String(merged.catalogFirmNr).trim() : undefined);

    const { products, currency } = await queryTenantProducts(connStr, { limit, search, catalogFirmNr });
    if (!products.length && demoMode) {
      const label = catalogTenant.toUpperCase();
      const demoProducts = Array.from({ length: 8 }, (_, i) => ({
        id: `demo-${i}`,
        code: `${label}-${String(i + 1).padStart(3, '0')}`,
        name: `${label} Ürün ${i + 1}`,
        price: 199 + i * 50,
        currency,
        inStock: true,
      }));
      return c.json({ products: demoProducts, currency, demo: true });
    }
    return c.json({ products, currency, demo: demoMode });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return c.json({ products: [], currency: 'TRY', demo: false, error: err?.message }, 500);
  }
});

app.get('/api/eticaret/product', async (c) => {
  try {
    const tenant = c.req.query('tenant')?.trim().toLowerCase() || '';
    const code = c.req.query('code')?.trim() || '';
    if (!tenant || !code) return c.json({ product: null });
    const connStr = await resolveEticaretConnStrAsync(tenant);
    if (!connStr) return c.json({ product: null });
    const settings = await loadEticaretSettingsFromPg(connStr);
    const registry = await loadRegistryEticaretSettings(tenant);
    const merged = mergeSettingsLayers(registry, settings);
    const catalogFirmNr = merged.catalogFirmNr ? String(merged.catalogFirmNr).trim() : undefined;
    const { products, currency } = await queryTenantProducts(connStr, { limit: 1, code, catalogFirmNr });
    const product = products[0] ? { ...products[0], currency } : null;
    return c.json({ product });
  } catch {
    return c.json({ product: null });
  }
});

app.get('/api/eticaret/orders', async (c) => {
  try {
    const tenant = c.req.query('tenant')?.trim().toLowerCase() || '';
    const connStr = await resolveEticaretConnStrAsync(tenant);
    if (!connStr) return c.json({ orders: [] });
    const pool = getEticaretPool(connStr);
    const sql = tenant
      ? `SELECT * FROM public.eticaret_web_orders WHERE tenant_code = $1 ORDER BY created_at DESC LIMIT 200`
      : `SELECT * FROM public.eticaret_web_orders ORDER BY created_at DESC LIMIT 200`;
    const result = await pool.query(sql, tenant ? [tenant] : []);
    return c.json({ orders: result.rows });
  } catch {
    return c.json({ orders: [] });
  }
});

app.post('/api/eticaret/inquiry', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const tenant = String(body.tenant_code || '').trim().toLowerCase();
    if (!tenant) return c.json({ error: 'tenant_code gerekli' }, 400);
    const connStr = await resolveEticaretConnStrAsync(tenant);
    if (!connStr) return c.json({ error: 'Server veritabanı çözülemedi' }, 400);
    const pool = getEticaretPool(connStr);
    const orderNo = `INQ-${Date.now().toString(36).toUpperCase()}`;
    const message = String(body.message || body.question || '').trim();
    await pool.query(
      `INSERT INTO public.eticaret_web_orders (
        tenant_code, order_no, status, demo_mode, customer_name, customer_email, customer_phone,
        payment_provider, payment_status, currency, subtotal, total, items, notes
      ) VALUES ($1, $2, 'inquiry', false, $3, $4, $5, 'inquiry', 'pending', 'TRY', 0, 0, '[]'::jsonb, $6)`,
      [
        tenant,
        orderNo,
        String(body.name || body.customer_name || ''),
        String(body.email || body.customer_email || ''),
        String(body.phone || body.customer_phone || ''),
        message,
      ],
    );
    return c.json({ ok: true, order_no: orderNo });
  } catch (error: unknown) {
    const err = error as { message?: string };
    return c.json({ ok: false, error: err?.message || 'inquiry failed' }, 500);
  }
});

app.post('/api/eticaret/submit-order', async (c) => {
    try {
        const body = (await c.req.json()) as Record<string, unknown>;
        const tenant = String(body.tenant_code || '').trim().toLowerCase();
        const connStr =
            resolveEticaretConnStr(body) ||
            (tenant ? await resolveEticaretConnStrAsync(tenant) : null);
        if (!connStr) {
            return c.json({ error: 'Veritabanı bağlantısı çözülemedi (connStr veya PG_DUMP_INTERNAL_URI + tenant)' }, 400);
        }
        const dbSettings = await loadEticaretSettingsFromPg(connStr);
        const registry = tenant ? await loadRegistryEticaretSettings(tenant) : {};
        const merged = mergeSettingsLayers(registry, dbSettings);
        const catalogFirmNr = await resolveCatalogFirmNr(connStr, {
          catalogFirmNr: merged.catalogFirmNr
            ? String(merged.catalogFirmNr)
            : body.firm_nr
              ? String(body.firm_nr)
              : undefined,
        });
        const payload = {
            tenant_code: body.tenant_code,
            demo_mode: body.demo_mode,
            firm_nr: catalogFirmNr,
            customer_name: body.customer_name,
            customer_email: body.customer_email,
            customer_phone: body.customer_phone,
            shipping_address: body.shipping_address,
            payment_provider: body.payment_provider,
            payment_status: body.payment_status,
            currency: body.currency,
            subtotal: body.subtotal,
            total: body.total,
            items: body.items,
            notes: body.notes,
        };
        const pool = getEticaretPool(connStr);
        const result = await pool.query(`SELECT public.eticaret_submit_web_order($1::jsonb) AS data`, [
            JSON.stringify(payload),
        ]);
        const data = result.rows[0]?.data ?? { ok: false };
        return c.json(data);
    } catch (error: unknown) {
        const err = error as { message?: string };
        console.error('[eticaret/submit-order]', error);
        return c.json({ ok: false, error: err?.message || 'submit-order failed' }, 500);
    }
});

app.post('/api/eticaret/payment/init', async (c) => {
    try {
        const body = (await c.req.json()) as Record<string, unknown>;
        const provider = String(body.provider || '');
        const tenant = String(body.tenantCode || body.tenant_code || '').trim().toLowerCase();
        const connStr =
            resolveEticaretConnStr(body) ||
            (tenant ? await resolveEticaretConnStrAsync(tenant) : null);
        let providerCfg: PaymentProviderConfig = {
            id: 'other',
            enabled: true,
            label: provider,
            mode: 'test',
        };
        if (connStr) {
            const pool = getEticaretPool(connStr);
            const row = await pool.query(
                `SELECT eticaret_settings FROM public.system_settings WHERE id = 1 LIMIT 1`
            );
            const settings = row.rows[0]?.eticaret_settings || {};
            const list = Array.isArray(settings.paymentProviders) ? settings.paymentProviders : [];
            const found = (list as PaymentProviderConfig[]).find((p) => String(p.id) === provider);
            if (found) providerCfg = { ...providerCfg, ...found };
        }
        const orderNo = String(body.orderNo || '');
        const orderId = String(body.orderId || '');
        const amount = Number(body.amount || 0);
        const currency = String(body.currency || 'TRY');
        const req: PaymentInitRequest = {
            tenantCode: String(body.tenantCode || body.tenant_code || ''),
            orderId,
            orderNo,
            amount,
            currency,
            provider: provider as PaymentInitRequest['provider'],
            customerEmail: body.customerEmail ? String(body.customerEmail) : undefined,
            customerName: body.customerName ? String(body.customerName) : undefined,
            returnUrl: String(body.returnUrl || ''),
            cancelUrl: body.cancelUrl ? String(body.cancelUrl) : undefined,
        };
        const result = await initProviderPayment(req, providerCfg);
        if (!result.ok) {
            return c.json({ ...result, error: result.message || 'Ödeme sağlayıcı yapılandırması eksik' }, 400);
        }
        return c.json({ ...result, amount, currency, orderNo, orderId });
    } catch (error: unknown) {
        const err = error as { message?: string };
        return c.json({ ok: false, error: err?.message || 'payment init failed' }, 500);
    }
});

app.get('/api/eticaret/storefront-config', async (c) => {
    try {
        const tenant = c.req.query('tenant')?.trim().toLowerCase() || '';
        const connStr = await resolveEticaretConnStrAsync(tenant, c.req.query('database') || undefined);
        const registry = tenant ? await loadRegistryEticaretSettings(tenant) : {};
        if (!connStr) {
            return c.json(buildStorefrontPayload(registry, tenant));
        }
        const dbSettings = await loadEticaretSettingsFromPg(connStr);
        const merged = mergeSettingsLayers(registry, dbSettings);
        return c.json(buildStorefrontPayload(merged, tenant));
    } catch {
        return c.json(buildStorefrontPayload({}, ''));
    }
});

app.get('/api/eticaret/payment-methods', async (c) => {
    try {
        const tenant = c.req.query('tenant')?.trim().toLowerCase() || '';
        const connStr = await resolveEticaretConnStrAsync(tenant, c.req.query('database') || undefined);
        if (!connStr) return c.json({ providers: [] });
        const settings = await loadEticaretSettingsFromPg(connStr);
        const registry = await loadRegistryEticaretSettings(tenant);
        const merged = mergeSettingsLayers(registry, settings);
        const list = Array.isArray(merged.paymentProviders) ? merged.paymentProviders : [];
        const providers = (list as Array<{ id?: string; enabled?: boolean; label?: string }>)
            .filter((p) => p.enabled)
            .map((p) => ({ id: p.id, label: p.label || p.id }));
        return c.json({ providers, demoMode: Boolean(merged.demoMode) });
    } catch {
        return c.json({ providers: [] });
    }
});

app.post('/api/pg_query', async (c) => {
    try {
        const { connStr, sql, params } = await c.req.json();

        if (!sql) return c.json({ error: 'SQL is required' }, 400);
        if (!connStr) return c.json({ error: 'Connection string is required' }, 400);

        const pool = getPool(connStr);
        const start = Date.now();
        const result = await pool.query(sql, params || []);
        const duration = Date.now() - start;

        console.log(`[PG Bridge] Query executed in ${duration}ms: ${sql.substring(0, 100)}...`);

        return c.json({
            rows: result.rows,
            rowCount: result.rowCount
        });
    } catch (error: any) {
        console.error('[PG Bridge Error]', error);
        return c.json({
            error: error.message,
            detail: error.detail,
            code: error.code
        }, 500);
    }
});

registerQrMenuBridgeRoutes(app);

/** Grafana HTTP API — admin basic auth (Docker ağı: http://grafana:3000) */
function grafanaAdminAuthHeader(): string {
    const user = (process.env.GRAFANA_ADMIN_USER || process.env.GF_SECURITY_ADMIN_USER || 'admin').trim();
    const pass = (
        process.env.GRAFANA_ADMIN_PASSWORD ||
        process.env.GF_SECURITY_ADMIN_PASSWORD ||
        'change_this_grafana_password'
    ).trim();
    return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
}

function grafanaBaseUrl(): string {
    return (process.env.GRAFANA_URL || 'http://grafana:3000').replace(/\/+$/, '');
}

function isSafePgDatabaseName(name: string): boolean {
    return /^[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(name);
}

app.get('/api/grafana/health', async (c) => {
    try {
        const res = await fetch(`${grafanaBaseUrl()}/api/health`, { method: 'GET' });
        const text = await res.text();
        return c.json({ ok: res.ok, status: res.status, body: text.slice(0, 200) });
    } catch (e: any) {
        return c.json({ ok: false, error: e?.message || String(e) }, 503);
    }
});

/**
 * Grafana hazır panolar — search API.
 * Query: ?q=retailex (opsiyonel)
 */
app.get('/api/grafana/dashboards', async (c) => {
    try {
        const q = String(c.req.query('q') || 'retailex').trim() || 'retailex';
        const url = `${grafanaBaseUrl()}/api/search?type=dash-db&query=${encodeURIComponent(q)}&limit=500`;
        const res = await fetch(url, {
            headers: { Authorization: grafanaAdminAuthHeader() },
        });
        if (!res.ok) {
            const t = await res.text();
            return c.json(
                { error: `Grafana search başarısız: ${res.status} ${t.slice(0, 200)}` },
                502
            );
        }
        const items = (await res.json()) as Array<{
            uid?: string;
            title?: string;
            url?: string;
            tags?: string[];
            folderTitle?: string;
        }>;
        const dashboards = (Array.isArray(items) ? items : [])
            .filter((d) => d?.uid)
            .map((d) => ({
                uid: String(d.uid),
                title: String(d.title || d.uid),
                url: String(d.url || `/d/${d.uid}`),
                tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
                folder: String(d.folderTitle || ''),
            }));
        return c.json({ ok: true, count: dashboards.length, dashboards });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 503);
    }
});

app.get('/api/grafana/postgres-database', async (c) => {
    try {
        const res = await fetch(`${grafanaBaseUrl()}/api/datasources/uid/postgres`, {
            headers: { Authorization: grafanaAdminAuthHeader() },
        });
        if (!res.ok) {
            const t = await res.text();
            return c.json({ error: `Grafana datasource okunamadı: ${res.status} ${t.slice(0, 200)}` }, 502);
        }
        const ds = (await res.json()) as { jsonData?: { database?: string }; database?: string };
        const database = String(ds.jsonData?.database || ds.database || '').trim();
        return c.json({ database });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 503);
    }
});

/**
 * Grafana PostgreSQL datasource → server DB adı.
 * Body: { database: "guzel" }
 */
app.post('/api/grafana/postgres-database', async (c) => {
    try {
        const body = (await c.req.json().catch(() => ({}))) as { database?: string };
        const database = String(body.database || '').trim();
        if (!database) return c.json({ error: 'database gerekli' }, 400);
        if (!isSafePgDatabaseName(database)) {
            return c.json({ error: 'Geçersiz veritabanı adı' }, 400);
        }

        const getRes = await fetch(`${grafanaBaseUrl()}/api/datasources/uid/postgres`, {
            headers: { Authorization: grafanaAdminAuthHeader() },
        });
        if (!getRes.ok) {
            const t = await getRes.text();
            return c.json(
                { error: `Grafana datasource bulunamadı: ${getRes.status} ${t.slice(0, 200)}` },
                502
            );
        }
        const ds = (await getRes.json()) as Record<string, unknown>;
        const id = ds.id;
        if (id == null) return c.json({ error: 'Grafana datasource id yok' }, 502);

        const jsonData = {
            ...((ds.jsonData as Record<string, unknown>) || {}),
            database,
            sslmode: 'disable',
            postgresVersion: 1500,
            timescaledb: false,
        };

        const putBody = {
            id,
            uid: ds.uid || 'postgres',
            name: ds.name || 'PostgreSQL',
            type: 'postgres',
            access: ds.access || 'proxy',
            url: ds.url || 'postgres:5432',
            user: ds.user || 'postgres',
            database,
            basicAuth: false,
            isDefault: false,
            jsonData,
            // Şifreyi silme — mevcut secure alanı koru
            secureJsonFields: { password: true },
        };

        const putRes = await fetch(`${grafanaBaseUrl()}/api/datasources/${id}`, {
            method: 'PUT',
            headers: {
                Authorization: grafanaAdminAuthHeader(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(putBody),
        });
        if (!putRes.ok) {
            const t = await putRes.text();
            return c.json(
                { error: `Grafana datasource güncellenemedi: ${putRes.status} ${t.slice(0, 300)}` },
                502
            );
        }

        console.log(`[PG Bridge] Grafana PostgreSQL database → ${database}`);
        return c.json({ ok: true, database });
    } catch (e: any) {
        console.error('[PG Bridge] grafana postgres-database:', e);
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

/**
 * Grafana PostgreSQL datasource üzerinden information_schema (tablo + kolon).
 * Query: firm, period, q (arama)
 */
app.get('/api/grafana/schema', async (c) => {
    try {
        const firm = String(c.req.query('firm') || '001').replace(/\D/g, '').padStart(3, '0').slice(0, 10) || '001';
        const period = String(c.req.query('period') || '01').replace(/\D/g, '').padStart(2, '0').slice(0, 10) || '01';
        const q = String(c.req.query('q') || '').trim().toLowerCase();

        const dbRes = await fetch(`${grafanaBaseUrl()}/api/datasources/uid/postgres`, {
            headers: { Authorization: grafanaAdminAuthHeader() },
        });
        if (!dbRes.ok) {
            const t = await dbRes.text();
            return c.json({ error: `Datasource okunamadı: ${dbRes.status} ${t.slice(0, 200)}` }, 502);
        }
        const ds = (await dbRes.json()) as { jsonData?: { database?: string }; database?: string };
        const database = String(ds.jsonData?.database || ds.database || '').trim();
        if (!database) {
            return c.json({ error: 'Grafana PostgreSQL database boş — önce DB bağlayın.' }, 400);
        }

        const firmLike = `rex_${firm}_%`;
        const periodLike = `rex_${firm}_${period}_%`;
        const rawSql = `
SELECT
  c.table_schema,
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable,
  c.ordinal_position
FROM information_schema.columns c
INNER JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema IN ('public','beauty','rest','wms','pos','logic')
  AND t.table_type = 'BASE TABLE'
  AND (
    c.table_name LIKE '${firmLike.replace(/'/g, "''")}'
    OR c.table_name LIKE '${periodLike.replace(/'/g, "''")}'
    OR c.table_name IN ('stores','firms','users','warehouses','branches','units')
  )
ORDER BY c.table_schema, c.table_name, c.ordinal_position
LIMIT 20000
`.trim();

        const queryRes = await fetch(`${grafanaBaseUrl()}/api/ds/query`, {
            method: 'POST',
            headers: {
                Authorization: grafanaAdminAuthHeader(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                queries: [
                    {
                        refId: 'A',
                        datasource: { type: 'postgres', uid: 'postgres' },
                        rawSql,
                        format: 'table',
                        rawQuery: true,
                    },
                ],
                from: String(Date.now() - 3600_000),
                to: String(Date.now()),
            }),
        });
        if (!queryRes.ok) {
            const t = await queryRes.text();
            return c.json(
                { error: `Grafana ds/query hata: ${queryRes.status} ${t.slice(0, 300)}` },
                502
            );
        }
        const payload = (await queryRes.json()) as {
            results?: Record<
                string,
                {
                    error?: string;
                    frames?: Array<{
                        schema?: { fields?: Array<{ name?: string }> };
                        data?: { values?: unknown[][] };
                    }>;
                }
            >;
        };
        const resultA = payload.results?.A;
        if (resultA?.error) {
            return c.json({ error: resultA.error, database }, 502);
        }
        const frame = resultA?.frames?.[0];
        const fields = frame?.schema?.fields || [];
        const values = frame?.data?.values || [];
        const colIndex: Record<string, number> = {};
        fields.forEach((f, i) => {
            if (f.name) colIndex[f.name] = i;
        });
        const rowCount = values[0]?.length ?? 0;
        const sensitive = new Set([
            'encrypted_password',
            'password',
            'password_hash',
            'raw_user_meta_data',
            'refresh_token',
            'access_token',
            'db_pass',
        ]);

        type Col = {
            columnName: string;
            dataType: string;
            isNullable: boolean;
            ordinalPosition: number;
        };
        type Tbl = {
            schemaName: string;
            tableName: string;
            logicalName: string;
            kind: string;
            columns: Col[];
        };
        const byKey = new Map<string, Tbl>();

        const classify = (tableName: string) => {
            const fp = `rex_${firm}_${period}_`;
            const f = `rex_${firm}_`;
            if (tableName.startsWith(fp)) return { kind: 'period', logicalName: tableName.slice(fp.length) };
            if (tableName.startsWith(f)) {
                const rest = tableName.slice(f.length);
                if (/^\d{2}_/.test(rest)) return { kind: 'period', logicalName: rest.replace(/^\d{2}_/, '') };
                return { kind: 'firm', logicalName: rest };
            }
            if (['stores', 'firms', 'users', 'warehouses', 'branches', 'units'].includes(tableName)) {
                return { kind: 'shared', logicalName: tableName };
            }
            return { kind: 'other', logicalName: tableName };
        };

        for (let i = 0; i < rowCount; i++) {
            const schemaName = String(values[colIndex.table_schema]?.[i] ?? 'public');
            const tableName = String(values[colIndex.table_name]?.[i] ?? '');
            const columnName = String(values[colIndex.column_name]?.[i] ?? '');
            if (!tableName || !columnName || sensitive.has(columnName)) continue;
            const key = `${schemaName}.${tableName}`;
            let tbl = byKey.get(key);
            if (!tbl) {
                const { kind, logicalName } = classify(tableName);
                tbl = { schemaName, tableName, logicalName, kind, columns: [] };
                byKey.set(key, tbl);
            }
            tbl.columns.push({
                columnName,
                dataType: String(values[colIndex.data_type]?.[i] ?? 'text'),
                isNullable: String(values[colIndex.is_nullable]?.[i] ?? 'YES') === 'YES',
                ordinalPosition: Number(values[colIndex.ordinal_position]?.[i] ?? 0),
            });
        }

        let tables = Array.from(byKey.values());
        if (q) {
            tables = tables
                .map((t) => {
                    const hit =
                        t.tableName.toLowerCase().includes(q) ||
                        t.logicalName.toLowerCase().includes(q) ||
                        t.schemaName.toLowerCase().includes(q);
                    if (hit) return t;
                    const cols = t.columns.filter((c) => c.columnName.toLowerCase().includes(q));
                    if (!cols.length) return null;
                    return { ...t, columns: cols };
                })
                .filter((t): t is Tbl => t != null);
        }

        const kindOrder: Record<string, number> = { period: 0, firm: 1, shared: 2, other: 3 };
        tables.sort((a, b) => {
            const kd = (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
            if (kd !== 0) return kd;
            return a.tableName.localeCompare(b.tableName);
        });

        return c.json({
            ok: true,
            database,
            firm,
            period,
            tableCount: tables.length,
            tables,
        });
    } catch (e: any) {
        console.error('[PG Bridge] grafana schema:', e);
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

function resolveGrafanaDashboardsDir(): string {
    const envPath = (process.env.GRAFANA_DASHBOARDS_PATH || '').trim();
    const candidates = [
        envPath,
        path.join(process.cwd(), 'docker/grafana/dashboards'),
        path.join(process.cwd(), '../docker/grafana/dashboards'),
        '/app/docker/grafana/dashboards',
        '/var/lib/grafana/dashboards',
    ].filter(Boolean);
    for (const p of candidates) {
        try {
            if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
        } catch {
            /* next */
        }
    }
    return '';
}

async function ensureGrafanaFolder(title: string): Promise<string | null> {
    try {
        const searchRes = await fetch(
            `${grafanaBaseUrl()}/api/folders?limit=100`,
            { headers: { Authorization: grafanaAdminAuthHeader() } }
        );
        if (searchRes.ok) {
            const folders = (await searchRes.json()) as Array<{ title?: string; uid?: string }>;
            const hit = (Array.isArray(folders) ? folders : []).find(
                (f) => String(f.title || '').toLowerCase() === title.toLowerCase()
            );
            if (hit?.uid) return String(hit.uid);
        }
        const createRes = await fetch(`${grafanaBaseUrl()}/api/folders`, {
            method: 'POST',
            headers: {
                Authorization: grafanaAdminAuthHeader(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ title }),
        });
        if (createRes.ok) {
            const body = (await createRes.json()) as { uid?: string };
            return body.uid ? String(body.uid) : null;
        }
    } catch (e) {
        console.warn('[PG Bridge] grafana folder:', e);
    }
    return null;
}

/**
 * Repo’daki JSON panoları Grafana API ile yükler (overwrite).
 * Dosya provisioning gecikse bile Rapor Oluşturucu çalışır.
 */
app.post('/api/grafana/dashboards/sync', async (c) => {
    try {
        const dir = resolveGrafanaDashboardsDir();
        if (!dir) {
            return c.json(
                {
                    error:
                        'Dashboard klasörü bulunamadı. Bridge imajını yeniden build edin veya GRAFANA_DASHBOARDS_PATH ayarlayın.',
                },
                500
            );
        }
        const files = fs
            .readdirSync(dir)
            .filter((f) => f.endsWith('.json') && f.startsWith('retailex-'));
        if (files.length === 0) {
            return c.json({ error: `Klasörde retailex-*.json yok: ${dir}` }, 404);
        }

        const folderUid = await ensureGrafanaFolder('RetailEX');
        const results: Array<{ file: string; uid?: string; ok: boolean; error?: string }> = [];

        for (const file of files) {
            const full = path.join(dir, file);
            try {
                const raw = fs.readFileSync(full, 'utf8');
                const dashboard = JSON.parse(raw) as Record<string, unknown>;
                dashboard.id = null;
                const putBody: Record<string, unknown> = {
                    dashboard,
                    overwrite: true,
                    message: 'RetailEX sync',
                };
                if (folderUid) putBody.folderUid = folderUid;

                const putRes = await fetch(`${grafanaBaseUrl()}/api/dashboards/db`, {
                    method: 'POST',
                    headers: {
                        Authorization: grafanaAdminAuthHeader(),
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(putBody),
                });
                const putJson = (await putRes.json().catch(() => ({}))) as {
                    status?: string;
                    uid?: string;
                    message?: string;
                };
                if (!putRes.ok) {
                    results.push({
                        file,
                        ok: false,
                        error: putJson.message || `HTTP ${putRes.status}`,
                    });
                } else {
                    results.push({
                        file,
                        uid: String(putJson.uid || dashboard.uid || ''),
                        ok: true,
                    });
                }
            } catch (e: any) {
                results.push({ file, ok: false, error: e?.message || String(e) });
            }
        }

        const okCount = results.filter((r) => r.ok).length;
        const failCount = results.length - okCount;
        console.log(
            `[PG Bridge] Grafana dashboards sync: ${okCount}/${results.length} ok (dir=${dir})`
        );
        return c.json({
            ok: failCount === 0,
            dir,
            total: results.length,
            okCount,
            failCount,
            results,
        });
    } catch (e: any) {
        console.error('[PG Bridge] grafana dashboards sync:', e);
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

/**
 * Frontend static JSON → Grafana (bridge diskte dosya olmasa da çalışır).
 * Body: { dashboard } | { dashboards: [...] }
 */
app.post('/api/grafana/dashboards/import', async (c) => {
    try {
        const body = (await c.req.json().catch(() => ({}))) as {
            dashboard?: Record<string, unknown>;
            dashboards?: Record<string, unknown>[];
        };
        const list = Array.isArray(body.dashboards)
            ? body.dashboards
            : body.dashboard
              ? [body.dashboard]
              : [];
        if (list.length === 0) {
            return c.json({ error: 'dashboard veya dashboards gerekli' }, 400);
        }

        const folderUid = await ensureGrafanaFolder('RetailEX');
        const results: Array<{ uid?: string; ok: boolean; error?: string }> = [];

        for (const dash of list) {
            try {
                const dashboard = { ...dash, id: null };
                const putBody: Record<string, unknown> = {
                    dashboard,
                    overwrite: true,
                    message: 'RetailEX import',
                };
                if (folderUid) putBody.folderUid = folderUid;
                const putRes = await fetch(`${grafanaBaseUrl()}/api/dashboards/db`, {
                    method: 'POST',
                    headers: {
                        Authorization: grafanaAdminAuthHeader(),
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(putBody),
                });
                const putJson = (await putRes.json().catch(() => ({}))) as {
                    uid?: string;
                    message?: string;
                };
                if (!putRes.ok) {
                    results.push({ ok: false, error: putJson.message || `HTTP ${putRes.status}` });
                } else {
                    results.push({ ok: true, uid: String(putJson.uid || dashboard.uid || '') });
                }
            } catch (e: any) {
                results.push({ ok: false, error: e?.message || String(e) });
            }
        }

        const okCount = results.filter((r) => r.ok).length;
        return c.json({
            ok: okCount === results.length,
            total: results.length,
            okCount,
            failCount: results.length - okCount,
            results,
        });
    } catch (e: any) {
        console.error('[PG Bridge] grafana dashboards import:', e);
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.get('/api/grafana/dashboards/uid/:uid', async (c) => {
    try {
        const uid = String(c.req.param('uid') || '').trim();
        if (!uid) return c.json({ error: 'uid gerekli' }, 400);
        const res = await fetch(`${grafanaBaseUrl()}/api/dashboards/uid/${encodeURIComponent(uid)}`, {
            headers: { Authorization: grafanaAdminAuthHeader() },
        });
        if (res.status === 404) return c.json({ ok: false, exists: false, uid }, 404);
        if (!res.ok) {
            const t = await res.text();
            return c.json({ error: t.slice(0, 200) }, 502);
        }
        return c.json({ ok: true, exists: true, uid });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 503);
    }
});

app.get('/api/grafana/dashboards/sync-status', async (c) => {
    try {
        const dir = resolveGrafanaDashboardsDir();
        const localFiles = dir
            ? fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f.startsWith('retailex-'))
            : [];
        const searchRes = await fetch(
            `${grafanaBaseUrl()}/api/search?type=dash-db&query=retailex&limit=500`,
            { headers: { Authorization: grafanaAdminAuthHeader() } }
        );
        const remote = searchRes.ok
            ? ((await searchRes.json()) as Array<{ uid?: string }>).map((d) => String(d.uid || ''))
            : [];
        const localUids = localFiles.map((f) => f.replace(/\.json$/, ''));
        const missing = localUids.filter((u) => !remote.includes(u));
        return c.json({
            ok: true,
            dir: dir || null,
            localCount: localFiles.length,
            remoteCount: remote.length,
            missing,
        });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 503);
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// SMS Gateway Endpoints — Mobil cihaz üzerinden SMS gönderimi
// ─────────────────────────────────────────────────────────────────────────────
import { smsGatewayService } from './messaging/smsGatewayService';

app.get('/api/sms-gateway/pending', async (c) => {
    const deviceId = c.req.query('device_id') || '';
    if (!deviceId) return c.json({ error: 'device_id gerekli' }, 400);

    try {
        await smsGatewayService.updateDeviceHeartbeat(deviceId);
        const items = await smsGatewayService.getPendingForDevice(deviceId, 20);
        return c.json({ items });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.post('/api/sms-gateway/mark-sent', async (c) => {
    try {
        const body = await c.req.json() as { id?: string; device_id?: string };
        if (!body.id || !body.device_id) return c.json({ error: 'id ve device_id gerekli' }, 400);
        await smsGatewayService.markSent(body.id, body.device_id);
        return c.json({ ok: true });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.post('/api/sms-gateway/mark-failed', async (c) => {
    try {
        const body = await c.req.json() as { id?: string; device_id?: string; error_text?: string };
        if (!body.id || !body.device_id) return c.json({ error: 'id ve device_id gerekli' }, 400);
        await smsGatewayService.markFailed(body.id, body.device_id, body.error_text || 'Bilinmeyen hata');
        return c.json({ ok: true });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.post('/api/sms-gateway/register', async (c) => {
    try {
        const body = await c.req.json() as { device_id?: string; device_name?: string; platform?: string };
        if (!body.device_id) return c.json({ error: 'device_id gerekli' }, 400);
        const result = await smsGatewayService.registerDevice({
            deviceId: body.device_id,
            deviceName: body.device_name || 'RetailEX Mobile',
            platform: (body.platform === 'ios' ? 'ios' : 'android') as 'android' | 'ios',
        });
        if (!result.success) return c.json({ error: result.error }, 500);
        return c.json({ ok: true });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.get('/api/sms-gateway/devices', async (c) => {
    try {
        const devices = await smsGatewayService.listDevices();
        return c.json({ devices });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.get('/api/sms-gateway/stats', async (c) => {
    try {
        const stats = await smsGatewayService.getQueueStats();
        return c.json(stats);
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.post('/api/sms-gateway/enqueue', async (c) => {
    try {
        const body = await c.req.json() as { phone?: string; message?: string; recipient_name?: string };
        if (!body.phone || !body.message) return c.json({ error: 'phone ve message gerekli' }, 400);
        const id = await smsGatewayService.enqueueSms({
            phone: body.phone,
            message: body.message,
            recipientName: body.recipient_name,
        });
        if (!id) return c.json({ error: 'Kuyruğa eklenemedi' }, 500);
        return c.json({ ok: true, id });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

app.post('/api/sms-gateway/enqueue-bulk', async (c) => {
    try {
        const body = await c.req.json() as { items?: Array<{ phone: string; message: string; recipient_name?: string }> };
        if (!body.items?.length) return c.json({ error: 'items dizisi gerekli' }, 400);
        const result = await smsGatewayService.enqueueBulkSms(body.items);
        return c.json({ ok: true, ...result });
    } catch (e: any) {
        return c.json({ error: e?.message || String(e) }, 500);
    }
});

// Port: BRIDGE_PORT (tercih) veya PORT; varsayılan 3001
const port = (() => {
    const raw = (process.env.BRIDGE_PORT || process.env.PORT || '3001').trim();
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 1 || n > 65535) {
        console.error(`[PG Bridge] Geçersiz port: ${raw}`);
        process.exit(1);
    }
    return n;
})();

const hostname = (process.env.BRIDGE_BIND || '0.0.0.0').trim() || '0.0.0.0';

function detectedLanIps(): string[] {
    const ips: string[] = [];
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
        for (const entry of entries || []) {
            const family = typeof entry.family === 'string' ? entry.family : String(entry.family);
            if (family !== 'IPv4' || entry.internal) continue;
            ips.push(entry.address);
        }
    }
    return Array.from(new Set(ips)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

const server = serve(
    {
        fetch: app.fetch,
        port,
        hostname,
    },
    () => {
        const lanIps = detectedLanIps();
        console.log(`🚀 SQL Bridge started on http://${hostname}:${port}`);
        console.log(`[PG Bridge] Bind: ${hostname}:${port}`);
        if (lanIps.length) {
            console.log(`[PG Bridge] LAN URL adayları: ${lanIps.map((ip) => `http://${ip}:${port}`).join(', ')}`);
        } else {
            console.log('[PG Bridge] LAN IPv4 adresi bulunamadı; ipconfig/ifconfig ile PC LAN IP adresini kontrol edin.');
        }
        void import('./logoRestBridgeAutosync')
            .then((m) => m.restoreLogoBridgeAutosyncFromDisk())
            .catch((e) => console.warn('[LogoAutosync] disk restore atlandı:', e));
    }
);

server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
        console.error(
            `[PG Bridge] Port ${port} zaten kullanımda (EADDRINUSE). Muhtemelen bridge zaten çalışıyor.`
        );
        console.error(
            '  → Yeni örnek açmayın; http://localhost:' +
                port +
                '/api/status ile kontrol edin.'
        );
        console.error(
            '  → Kapatmak için: netstat -ano | findstr :' +
                port +
                '  (LISTENING satırındaki PID’yi Görev Yöneticisi veya Stop-Process ile sonlandırın)'
        );
        console.error('  → Farklı port: PowerShell’de $env:BRIDGE_PORT=3002; npm run bridge');
    } else {
        console.error('[PG Bridge] Sunucu hatası:', err);
    }
    process.exit(1);
});


