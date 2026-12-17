import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { simulatedKona } from '../src/client/obd/simulator/cars';
import { SimulatedElm327 } from '../src/client/obd/simulator/simulatedElm';
import { ScanSession } from '../src/client/session/scanSession';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { emptyReport } from '../src/shared/report';

const SECRET = 'd'.repeat(40);
const PASSWORD = 'correct-horse-battery';
const jsonHeaders = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

describe('Debug CAN capture, separate DB context, and admin management', () => {
  it('captures low-level CAN TX/RX traces, stores them in isolated can-debug.db, and supports view/export/delete', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'soh-candebug-test-'));
    try {
      const app = await buildApp(
        loadConfig({
          NODE_ENV: 'test',
          DATA_DIR: tmpDir,
          SESSION_SECRET: SECRET,
          ADMIN_PASSWORD: PASSWORD,
          ACCESS_CODES: 'CAN-DEBUG-CODE-1',
        }),
        { logger: false },
      );

      // Verify separate SQLite databases exist in DATA_DIR
      expect(existsSync(path.join(tmpDir, 'soh.db'))).toBe(true);
      expect(existsSync(path.join(tmpDir, 'can-debug.db'))).toBe(true);

      const adminLogin = await app.inject({
        method: 'POST',
        url: '/api/admin/session',
        headers: jsonHeaders,
        payload: { password: PASSWORD },
      });
      expect(adminLogin.statusCode).toBe(200);
      const admin = { ...jsonHeaders, cookie: cookieOf(adminLogin) };

      const clientLogin = await app.inject({
        method: 'POST',
        url: '/api/session',
        headers: jsonHeaders,
        payload: { code: 'CAN-DEBUG-CODE-1' },
      });
      const client = { ...jsonHeaders, cookie: cookieOf(clientLogin) };

      // 1. Disabled by default: /api/session reports debugCanEnabled: false & uploads are skipped
      const initialSess = await app.inject({ method: 'GET', url: '/api/session', headers: client });
      expect(initialSess.json()).toMatchObject({ debugCanEnabled: false });

      const skipped = await app.inject({
        method: 'POST',
        url: '/api/can-debug',
        headers: client,
        payload: {
          phase: 'error',
          transport: 'ble',
          entries: [{ at: 10, kind: 'tx', cmd: 'ATZ' }],
        },
      });
      expect(skipped.statusCode).toBe(202);
      expect(skipped.json()).toMatchObject({ recorded: false, reason: 'disabled' });

      // 2. Enable Debug CAN via admin settings
      const enabledRes = await app.inject({
        method: 'PUT',
        url: '/api/admin/settings',
        headers: admin,
        payload: { debugCanEnabled: true },
      });
      expect(enabledRes.statusCode).toBe(200);
      expect(enabledRes.json()).toMatchObject({ debugCanEnabled: true });

      const activeSess = await app.inject({ method: 'GET', url: '/api/session', headers: client });
      expect(activeSess.json()).toMatchObject({ debugCanEnabled: true });

      // 3. Demo/simulator sessions must NEVER capture CAN debug traces or be stored
      const simTransport = new SimulatedElm327(simulatedKona(), 0);
      const demoSession = new ScanSession(simTransport, {
        locale: 'en',
        profile: 'auto',
        debugCan: true,
      });
      await demoSession.run();
      expect(demoSession.getCanTrace()).toEqual([]);

      const demoRejected = await app.inject({
        method: 'POST',
        url: '/api/can-debug',
        headers: client,
        payload: {
          phase: 'done',
          profileId: 'hyundai-kia',
          transport: 'simulator',
          entries: [{ at: 10, kind: 'tx', cmd: 'ATZ' }],
        },
      });
      expect(demoRejected.statusCode).toBe(202);
      expect(demoRejected.json()).toMatchObject({ recorded: false, reason: 'simulator_excluded' });

      // 4. Run ScanSession over a real adapter transport ('ble') -> captures TX/RX & logs
      const bleTransport = new SimulatedElm327(simulatedKona(), 0);
      Object.defineProperty(bleTransport, 'kind', { value: 'ble' });
      const session = new ScanSession(bleTransport, {
        locale: 'en',
        profile: 'auto',
        debugCan: true,
      });
      const report = await session.run();
      const trace = session.getCanTrace();
      expect(trace.some((e) => e.kind === 'tx' && e.cmd === 'ATZ')).toBe(true);
      expect(trace.some((e) => e.kind === 'rx' && e.cmd === '0902')).toBe(true);
      expect(trace.some((e) => e.kind === 'log')).toBe(true);

      // 5. Upload captured CAN debug trace
      const uploaded = await app.inject({
        method: 'POST',
        url: '/api/can-debug',
        headers: client,
        payload: {
          phase: 'done',
          profileId: report.meta.profileId,
          make: report.vehicle.make,
          model: report.vehicle.model,
          year: report.vehicle.year,
          transport: report.meta.adapter.transport,
          adapterName: report.meta.adapter.name,
          adapterFirmware: report.meta.adapter.firmware,
          protocol: report.meta.protocol,
          entries: trace,
        },
      });
      expect(uploaded.statusCode).toBe(201);
      const createdId = (uploaded.json() as { id: string }).id;

      // Upload a failing trace as well for filtering test
      const failedUpload = await app.inject({
        method: 'POST',
        url: '/api/can-debug',
        headers: client,
        payload: {
          phase: 'error',
          profileId: 'vw-ev',
          make: 'Volkswagen',
          model: 'ID.3',
          transport: 'ble',
          adapterName: 'vLinker MC+',
          errorMessage: 'Session stopped: 2101 no data',
          entries: [
            { at: 15, kind: 'tx', cmd: '22028C' },
            { at: 55, kind: 'rx', cmd: '22028C', lines: ['NO DATA'], durationMs: 40 },
            { at: 60, kind: 'error', cmd: '22028C', text: 'NO DATA' },
          ],
        },
      });
      expect(failedUpload.statusCode).toBe(201);

      // 5. Confirm strict DB isolation: soh.db has NO can_debug_sessions table, can-debug.db holds both sessions
      const sohDb = new DatabaseSync(path.join(tmpDir, 'soh.db'));
      const sohTables = sohDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'can_debug_sessions'")
        .all();
      expect(sohTables).toHaveLength(0);
      sohDb.close();

      // 6. Unauthorized caller cannot access admin CAN debug endpoints
      expect((await app.inject({ method: 'GET', url: '/api/admin/can-debug' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: `/api/admin/can-debug/${createdId}/export` })).statusCode).toBe(401);

      // 7. Admin list, filter, detail view, text export, and deletion
      const listed = await app.inject({
        method: 'GET',
        url: '/api/admin/can-debug?phase=error&q=ID.3',
        headers: admin,
      });
      expect(listed.statusCode).toBe(200);
      const listJson = listed.json() as {
        enabled: boolean;
        total: number;
        stats: { total: number; done: number; error: number };
        items: Array<{ id: string; profileId: string }>;
      };
      expect(listJson.enabled).toBe(true);
      expect(listJson.total).toBe(1);
      expect(listJson.stats).toMatchObject({ total: 2, done: 1, error: 1 });
      expect(listJson.items[0]?.profileId).toBe('vw-ev');

      const detail = await app.inject({
        method: 'GET',
        url: `/api/admin/can-debug/${createdId}`,
        headers: admin,
      });
      expect(detail.statusCode).toBe(200);
      expect((detail.json() as { entries: unknown[] }).entries.length).toBe(trace.length);

      const exported = await app.inject({
        method: 'GET',
        url: `/api/admin/can-debug/${createdId}/export`,
        headers: admin,
      });
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toContain('text/plain');
      expect(exported.headers['content-disposition']).toContain('.txt');
      expect(exported.body).toContain('Sohastic EV CAN / OBD-II Debug Session');
      expect(exported.body).toContain('TX    > ATZ');

      const delOne = await app.inject({
        method: 'DELETE',
        url: `/api/admin/can-debug/${createdId}`,
        headers: { 'sec-fetch-site': 'same-origin', cookie: admin.cookie },
      });
      expect(delOne.statusCode).toBe(204);

      const clearAll = await app.inject({
        method: 'DELETE',
        url: '/api/admin/can-debug',
        headers: { 'sec-fetch-site': 'same-origin', cookie: admin.cookie },
      });
      expect(clearAll.statusCode).toBe(200);
      expect(clearAll.json()).toMatchObject({ deleted: 1 });

      await app.close();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Public Most Scanned Models in /api/session', () => {
  it('returns models ordered by scan frequency with SOH average and without exposing scan counts', async () => {
    const app = await buildApp(
      loadConfig({
        NODE_ENV: 'test',
        SESSION_SECRET: SECRET,
        ADMIN_PASSWORD: PASSWORD,
        ACCESS_CODES: 'SEED-MODELS-1',
      }),
      { logger: false },
    );

    const clientLogin = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: jsonHeaders,
      payload: { code: 'SEED-MODELS-1' },
    });
    const client = { ...jsonHeaders, cookie: cookieOf(clientLogin) };

    const addScan = async (make: string, model: string, profileId: 'hyundai-kia' | 'vw-ev' | 'nissan-leaf' | 'tesla-3y', soh: number) => {
      const r = emptyReport('en', profileId, 'simulator');
      r.vehicle.make = make;
      r.vehicle.model = model;
      r.battery.sohPct = soh;
      r.battery.sohSource = 'bms';
      const res = await app.inject({ method: 'POST', url: '/api/scans', headers: client, payload: r });
      expect(res.statusCode).toBe(200);
    };

    // Seed 3x Kona Electric, 2x ID.3, 1x LEAF, 1x Model 3
    await addScan('Hyundai', 'Kona Electric', 'hyundai-kia', 94.0);
    await addScan('Hyundai', 'Kona Electric', 'hyundai-kia', 96.0);
    await addScan('Hyundai', 'Kona Electric', 'hyundai-kia', 95.0);
    await addScan('Volkswagen', 'ID.3', 'vw-ev', 91.2);
    await addScan('Volkswagen', 'ID.3', 'vw-ev', 92.8);
    await addScan('Nissan', 'LEAF', 'nissan-leaf', 84.5);
    await addScan('Tesla', 'Model 3', 'tesla-3y', 93.4);

    const sess = await app.inject({ method: 'GET', url: '/api/session', headers: client });
    expect(sess.statusCode).toBe(200);
    const body = sess.json() as {
      publicStats: { finishedScans: number; topModels: Array<Record<string, unknown>> };
    };
    expect(body.publicStats.finishedScans).toBeGreaterThanOrEqual(7);
    expect(body.publicStats.topModels).toHaveLength(4);
    expect(body.publicStats.topModels[0]).toEqual({ make: 'Hyundai', model: 'Kona Electric', avgSoh: 95 });
    expect(body.publicStats.topModels[1]).toEqual({ make: 'Volkswagen', model: 'ID.3', avgSoh: 92 });

    // Strictly verify NO scan count field is exposed on public topModels entries
    for (const row of body.publicStats.topModels) {
      expect(Object.keys(row).sort()).toEqual(['avgSoh', 'make', 'model']);
    }

    await app.close();
  });
});
