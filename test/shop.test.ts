import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';

const SECRET = 'z'.repeat(40);
const PASSWORD = 'correct-horse-battery';
const json = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

async function setup(env: Record<string, string> = {}) {
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, ...env }),
    { logger: false },
  );
  const login = await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: PASSWORD } });
  expect(login.statusCode).toBe(200);
  const admin = { ...json, cookie: cookieOf(login) };
  return { app, admin };
}

describe('marketplace storefront & admin', () => {
  it('seeds starter EV diagnostic hardware and filters by category', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/shop/products' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: Array<{ id: string; category: string; active: boolean; stock: number }> };
    expect(body.items.length).toBe(4);
    expect(body.items.every((p) => p.active && p.stock > 0)).toBe(true);

    const kits = (await app.inject({ method: 'GET', url: '/api/shop/products?category=kits' })).json() as {
      items: Array<{ category: string }>;
    };
    expect(kits.items.length).toBe(1);
    expect(kits.items[0]!.category).toBe('kits');
    await app.close();
  });

  it('computes order totals server-side, decrements stock atomically, and enforces stock limits', async () => {
    const { app } = await setup();

    const products = ((await app.inject({ method: 'GET', url: '/api/shop/products' })).json() as {
      items: Array<{ id: string; priceCents: number; stock: number }>;
    }).items;
    const target = products.find((p) => p.id === 'prod-workshop-kit')!;
    const initialStock = target.stock;

    // Cross-site request is rejected by CSRF protection.
    const csrf = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      payload: {
        customerName: 'Alex Ionescu',
        customerEmail: 'alex@example.com',
        customerPhone: '+40722111222',
        shippingAddress: 'Str. Exemplu 12',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400001',
        paymentMethod: 'cod',
        items: [{ productId: target.id, quantity: 2 }],
      },
    });
    expect(csrf.statusCode).toBe(403);

    // Valid order computes total purely from database prices and reduces stock.
    const ok = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: json,
      payload: {
        customerName: 'Alex Ionescu',
        customerEmail: 'alex@example.com',
        customerPhone: '+40722111222',
        shippingAddress: 'Str. Exemplu 12',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400001',
        paymentMethod: 'invoice',
        items: [{ productId: target.id, quantity: 2 }],
      },
    });
    expect(ok.statusCode).toBe(201);
    const created = ok.json() as { order: { orderNumber: string; totalCents: number; status: string } };
    expect(created.order.orderNumber).toMatch(/^ORD-/);
    expect(created.order.totalCents).toBe(target.priceCents * 2);
    expect(created.order.status).toBe('pending');

    const after = ((await app.inject({ method: 'GET', url: '/api/shop/products' })).json() as {
      items: Array<{ id: string; stock: number }>;
    }).items.find((p) => p.id === target.id)!;
    expect(after.stock).toBe(initialStock - 2);

    // Ordering more than remaining stock fails with 409 without modifying stock.
    const over = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: json,
      payload: {
        customerName: 'Alex Ionescu',
        customerEmail: 'alex@example.com',
        customerPhone: '+40722111222',
        shippingAddress: 'Str. Exemplu 12',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400001',
        paymentMethod: 'cod',
        items: [{ productId: target.id, quantity: initialStock }],
      },
    });
    expect(over.statusCode).toBe(409);

    const still = ((await app.inject({ method: 'GET', url: '/api/shop/products' })).json() as {
      items: Array<{ id: string; stock: number }>;
    }).items.find((p) => p.id === target.id)!;
    expect(still.stock).toBe(initialStock - 2);

    await app.close();
  });

  it('requires authentication for admin product/order routes, validates images, and restores stock on cancellation', async () => {
    const { app, admin } = await setup();

    expect((await app.inject({ method: 'GET', url: '/api/admin/products' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/admin/orders' })).statusCode).toBe(401);

    // Reject SVG or unsafe image data URLs for product photos.
    const badImg = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: admin,
      payload: {
        title: 'Bad Photo Adapter',
        subtitle: 'Test',
        description: 'Test product description',
        category: 'adapters',
        priceCents: 3000,
        currency: 'EUR',
        stock: 5,
        imageDataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
        active: true,
      },
    });
    expect(badImg.statusCode).toBe(400);

    // Create a valid product via admin.
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: admin,
      payload: {
        title: 'OBD Extension Ribbon',
        subtitle: 'Flat right-angle 30cm',
        description: 'Low-profile flat 16-pin OBD-II extension cable.',
        category: 'cables',
        priceCents: 1900,
        currency: 'EUR',
        stock: 5,
        imageKey: 'tesla-harness',
        active: true,
        sortOrder: 9,
      },
    });
    expect(created.statusCode).toBe(201);
    const prod = created.json() as { id: string; stock: number };

    // Customer places an order for 3 units.
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: json,
      payload: {
        customerName: 'Maria Pop',
        customerEmail: 'maria@example.com',
        customerPhone: '+40744555666',
        shippingAddress: 'Bd. Unirii 4',
        shippingCity: 'Brasov',
        postalCode: '500002',
        paymentMethod: 'cod',
        items: [{ productId: prod.id, quantity: 3 }],
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const order = (orderRes.json() as { order: { id: string } }).order;

    // Cancelling the order restores all 3 units to stock.
    const cancelled = await app.inject({
      method: 'PATCH',
      url: `/api/admin/orders/${order.id}`,
      headers: admin,
      payload: { status: 'cancelled' },
    });
    expect(cancelled.statusCode).toBe(200);
    expect((cancelled.json() as { status: string }).status).toBe('cancelled');

    const adminProds = (await app.inject({ method: 'GET', url: '/api/admin/products', headers: admin })).json() as {
      items: Array<{ id: string; stock: number }>;
    };
    expect(adminProds.items.find((p) => p.id === prod.id)?.stock).toBe(5);

    // Hiding the product removes it from the public shop list.
    await app.inject({ method: 'PATCH', url: `/api/admin/products/${prod.id}`, headers: admin, payload: { active: false } });
    const publicList = (await app.inject({ method: 'GET', url: '/api/shop/products' })).json() as { items: Array<{ id: string }> };
    expect(publicList.items.some((p) => p.id === prod.id)).toBe(false);

    // Deleting removes it completely.
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/products/${prod.id}`, headers: { 'sec-fetch-site': 'same-origin', cookie: admin.cookie } })).statusCode).toBe(204);

    await app.close();
  });

  it('attaches signed-in user account to orders and returns personal order history', async () => {
    const { app } = await setup({ REQUIRE_CODE: 'false', ACCOUNTS: 'true' });

    expect((await app.inject({ method: 'GET', url: '/api/shop/my-orders' })).statusCode).toBe(401);

    const reg = await app.inject({
      method: 'POST',
      url: '/api/account',
      headers: json,
      payload: { email: 'buyer@example.com', password: 'strong-password-123', name: 'Buyer One' },
    });
    expect(reg.statusCode).toBe(200);
    const buyer = { ...json, cookie: cookieOf(reg) };

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: buyer,
      payload: {
        customerName: 'Buyer One',
        customerEmail: 'buyer@example.com',
        customerPhone: '+40700112233',
        shippingAddress: 'Calea Victoriei 10',
        shippingCity: 'Bucuresti',
        postalCode: '010001',
        paymentMethod: 'cod',
        items: [{ productId: 'prod-vlinker-ble', quantity: 1 }],
      },
    });
    expect(orderRes.statusCode).toBe(201);

    const mine = await app.inject({ method: 'GET', url: '/api/shop/my-orders', headers: buyer });
    expect(mine.statusCode).toBe(200);
    const body = mine.json() as { items: Array<{ customerEmail: string; items: Array<{ productId: string }> }> };
    expect(body.items.length).toBe(1);
    expect(body.items[0]!.items[0]!.productId).toBe('prod-vlinker-ble');

    await app.close();
  });

  it('disables storefront endpoints and exposes shopEnabled=false in /api/session when deactivated in admin', async () => {
    const { app, admin } = await setup({ REQUIRE_CODE: 'false', ACCOUNTS: 'true' });

    const reg = await app.inject({
      method: 'POST',
      url: '/api/account',
      headers: json,
      payload: { email: 'shopper@example.com', password: 'strong-password-123', name: 'Shopper' },
    });
    expect(reg.statusCode).toBe(200);
    const shopper = { ...json, cookie: cookieOf(reg) };

    const disable = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { shopEnabled: false },
    });
    expect(disable.statusCode).toBe(200);

    const sessOff = (await app.inject({ method: 'GET', url: '/api/session' })).json() as { shopEnabled: boolean };
    expect(sessOff.shopEnabled).toBe(false);

    const listOff = await app.inject({ method: 'GET', url: '/api/shop/products' });
    expect(listOff.statusCode).toBe(404);
    expect((listOff.json() as { error: string }).error).toBe('marketplace unavailable');

    const orderOff = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: shopper,
      payload: {
        customerName: 'Shopper',
        customerEmail: 'shopper@example.com',
        customerPhone: '+40700112233',
        shippingAddress: 'Str. Test 1',
        shippingCity: 'Cluj',
        postalCode: '400001',
        paymentMethod: 'cod',
        items: [{ productId: 'prod-vlinker-ble', quantity: 1 }],
      },
    });
    expect(orderOff.statusCode).toBe(404);

    const myOff = await app.inject({ method: 'GET', url: '/api/shop/my-orders', headers: shopper });
    expect(myOff.statusCode).toBe(404);

    const enable = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { shopEnabled: true },
    });
    expect(enable.statusCode).toBe(200);

    const sessOn = (await app.inject({ method: 'GET', url: '/api/session' })).json() as { shopEnabled: boolean };
    expect(sessOn.shopEnabled).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/api/shop/products' })).statusCode).toBe(200);

    await app.close();
  });

  it('allows customers to safely update pending orders and cancel before shipment with cross-user isolation', async () => {
    const { app, admin } = await setup({ REQUIRE_CODE: 'false', ACCOUNTS: 'true' });

    const regA = await app.inject({
      method: 'POST',
      url: '/api/account',
      headers: json,
      payload: { email: 'alice@example.com', password: 'strong-password-123', name: 'Alice' },
    });
    const alice = { ...json, cookie: cookieOf(regA) };

    const regB = await app.inject({
      method: 'POST',
      url: '/api/account',
      headers: json,
      payload: { email: 'bob@example.com', password: 'strong-password-123', name: 'Bob' },
    });
    const bob = { ...json, cookie: cookieOf(regB) };

    const beforeStock = ((await app.inject({ method: 'GET', url: '/api/shop/products' })).json() as {
      items: Array<{ id: string; stock: number }>;
    }).items.find((p) => p.id === 'prod-canfd-usb')!.stock;

    const place = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: alice,
      payload: {
        customerName: 'Alice',
        customerEmail: 'alice@example.com',
        customerPhone: '+40711000111',
        shippingAddress: 'Str. Initiala 1',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400001',
        paymentMethod: 'cod',
        items: [{ productId: 'prod-canfd-usb', quantity: 2 }],
      },
    });
    expect(place.statusCode).toBe(201);
    const order = (place.json() as { order: { id: string; shippingAddress: string } }).order;

    // Another user cannot edit or cancel Alice's order.
    const crossEdit = await app.inject({
      method: 'PATCH',
      url: `/api/shop/my-orders/${order.id}`,
      headers: bob,
      payload: {
        customerPhone: '+40799999999',
        shippingAddress: 'Hack Street 9',
        shippingCity: 'Timisoara',
        postalCode: '300001',
      },
    });
    expect(crossEdit.statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: `/api/shop/my-orders/${order.id}/cancel`, headers: { 'sec-fetch-site': 'same-origin', cookie: bob.cookie } })).statusCode,
    ).toBe(404);

    // While pending, Alice can update delivery details.
    const edited = await app.inject({
      method: 'PATCH',
      url: `/api/shop/my-orders/${order.id}`,
      headers: alice,
      payload: {
        customerPhone: '+40711222333',
        shippingAddress: 'Bd. Eroilor 15',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400129',
        notes: 'Call on arrival',
      },
    });
    expect(edited.statusCode).toBe(200);
    expect((edited.json() as { order: { shippingAddress: string; notes: string } }).order).toMatchObject({
      shippingAddress: 'Bd. Eroilor 15',
      notes: 'Call on arrival',
    });

    // Once admin confirms the order, delivery editing is locked (409), while cancellation before shipping still works.
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/orders/${order.id}`,
      headers: admin,
      payload: { status: 'confirmed' },
    });
    const lockedEdit = await app.inject({
      method: 'PATCH',
      url: `/api/shop/my-orders/${order.id}`,
      headers: alice,
      payload: {
        customerPhone: '+40711222333',
        shippingAddress: 'Another Street 2',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400129',
      },
    });
    expect(lockedEdit.statusCode).toBe(409);

    // Cancel confirmed order -> succeeds and restores reserved stock.
    const cancelled = await app.inject({
      method: 'POST',
      url: `/api/shop/my-orders/${order.id}/cancel`,
      headers: { 'sec-fetch-site': 'same-origin', cookie: alice.cookie },
    });
    expect(cancelled.statusCode).toBe(200);
    expect((cancelled.json() as { order: { status: string } }).order.status).toBe('cancelled');

    const afterCancelStock = ((await app.inject({ method: 'GET', url: '/api/shop/products' })).json() as {
      items: Array<{ id: string; stock: number }>;
    }).items.find((p) => p.id === 'prod-canfd-usb')!.stock;
    expect(afterCancelStock).toBe(beforeStock);

    // Place a second order and mark it shipped -> customer cannot cancel shipped order.
    const place2 = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: alice,
      payload: {
        customerName: 'Alice',
        customerEmail: 'alice@example.com',
        customerPhone: '+40711000111',
        shippingAddress: 'Str. Initiala 1',
        shippingCity: 'Cluj-Napoca',
        postalCode: '400001',
        paymentMethod: 'invoice',
        items: [{ productId: 'prod-canfd-usb', quantity: 1 }],
      },
    });
    const order2 = (place2.json() as { order: { id: string } }).order;
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/orders/${order2.id}`,
      headers: admin,
      payload: { status: 'shipped' },
    });
    expect(
      (await app.inject({ method: 'POST', url: `/api/shop/my-orders/${order2.id}/cancel`, headers: { 'sec-fetch-site': 'same-origin', cookie: alice.cookie } })).statusCode,
    ).toBe(409);

    await app.close();
  });

  it('parses BNR XML & ECB JSON rates, auto-detects RON for Romania, and applies configurable shipping fees and thresholds', async () => {
    const {
      clearFxCacheForTests,
      parseBnrEurToRonXml,
      fetchNationalEurToRonRate,
    } = await import('../src/server/utils/fx');
    clearFxCacheForTests();

    const sampleBnrXml = `<?xml version="1.0" encoding="utf-8"?>
      <DataSet xmlns="http://www.bnr.ro/xsd">
        <Body>
          <PublishingDate>2026-12-14</PublishingDate>
          <Cube date="2026-12-14">
            <Rate currency="EUR">4.9765</Rate>
          </Cube>
        </Body>
      </DataSet>`;
    expect(parseBnrEurToRonXml(sampleBnrXml)).toEqual({ rate: 4.9765, bnrDate: '2026-12-14' });

    const bnrFetch: typeof fetch = async () => new Response(sampleBnrXml, { status: 200 });
    const bnrRate = await fetchNationalEurToRonRate(bnrFetch);
    expect(bnrRate).toMatchObject({ eurToRon: 4.9765, source: 'bnr', bnrDate: '2026-12-14' });

    const ecbFallbackFetch: typeof fetch = async (input) => {
      if (String(input).includes('bnr.ro')) return new Response('down', { status: 503 });
      return new Response(JSON.stringify({ rates: { RON: 4.9812 }, date: '2026-12-14' }), { status: 200 });
    };
    const ecbRate = await fetchNationalEurToRonRate(ecbFallbackFetch);
    expect(ecbRate).toMatchObject({ eurToRon: 4.9812, source: 'ecb', bnrDate: '2026-12-14' });

    const { app, admin } = await setup({ REQUIRE_CODE: 'false' });

    // Configure manual EUR -> RON rate, €12 shipping fee, and €100 free shipping threshold.
    const setCfg = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: {
        fxMode: 'manual',
        fxManualEurToRon: 5.0,
        shopShippingFeeCents: 1200,
        shopFreeShippingMinCents: 10000,
      },
    });
    expect(setCfg.statusCode).toBe(200);

    // Romanian visitor via Cloudflare header or Bucharest timezone defaults to RON; others default to EUR.
    const roProducts = (
      await app.inject({ method: 'GET', url: '/api/shop/products', headers: { 'cf-ipcountry': 'RO' } })
    ).json() as { visitorCountry: string; config: { defaultCurrency: string; eurToRonRate: number; fxSource: string } };
    expect(roProducts.visitorCountry).toBe('RO');
    expect(roProducts.config).toMatchObject({ defaultCurrency: 'RON', eurToRonRate: 5, fxSource: 'manual' });

    const tzRoSession = (
      await app.inject({ method: 'GET', url: '/api/session?tz=Europe/Bucharest' })
    ).json() as { visitorCountry: string; shopConfig: { defaultCurrency: string } };
    expect(tzRoSession.visitorCountry).toBe('RO');
    expect(tzRoSession.shopConfig.defaultCurrency).toBe('RON');

    const deProducts = (
      await app.inject({ method: 'GET', url: '/api/shop/products', headers: { 'cf-ipcountry': 'DE' } })
    ).json() as { visitorCountry: string; config: { defaultCurrency: string } };
    expect(deProducts.visitorCountry).toBe('DE');
    expect(deProducts.config.defaultCurrency).toBe('EUR');

    // Order below €100 threshold (1 × €45 Tesla harness) in RON -> €45 * 5 = 225 RON + €12 * 5 = 60 RON shipping = 285 RON.
    const belowThreshold = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: json,
      payload: {
        customerName: 'Ioana Marin',
        customerEmail: 'ioana@example.ro',
        customerPhone: '+40722000111',
        shippingAddress: 'Str. Dorobanti 8',
        shippingCity: 'Bucuresti',
        postalCode: '010571',
        paymentMethod: 'cod',
        currency: 'RON',
        items: [{ productId: 'prod-tesla-harness', quantity: 1 }],
      },
    });
    expect(belowThreshold.statusCode).toBe(201);
    expect((belowThreshold.json() as { order: Record<string, unknown> }).order).toMatchObject({
      currency: 'RON',
      subtotalCents: 22500,
      shippingCents: 6000,
      totalCents: 28500,
      fxRate: 5,
    });

    // Order at/above €100 threshold (3 × €45 = €135) in RON -> free shipping (shippingCents = 0).
    const aboveThreshold = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: json,
      payload: {
        customerName: 'Ioana Marin',
        customerEmail: 'ioana@example.ro',
        customerPhone: '+40722000111',
        shippingAddress: 'Str. Dorobanti 8',
        shippingCity: 'Bucuresti',
        postalCode: '010571',
        paymentMethod: 'cod',
        currency: 'RON',
        items: [{ productId: 'prod-tesla-harness', quantity: 3 }],
      },
    });
    expect(aboveThreshold.statusCode).toBe(201);
    expect((aboveThreshold.json() as { order: Record<string, unknown> }).order).toMatchObject({
      currency: 'RON',
      subtotalCents: 67500,
      shippingCents: 0,
      totalCents: 67500,
    });

    // Setting freeShippingMinCents = 0 always charges shipping fee even on large orders.
    await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { shopFreeShippingMinCents: 0 },
    });
    const alwaysFee = await app.inject({
      method: 'POST',
      url: '/api/shop/orders',
      headers: json,
      payload: {
        customerName: 'Max Weber',
        customerEmail: 'max@example.de',
        customerPhone: '+49170123456',
        shippingAddress: 'Hauptstr 1',
        shippingCity: 'Munich',
        postalCode: '80331',
        paymentMethod: 'invoice',
        currency: 'EUR',
        items: [{ productId: 'prod-workshop-kit', quantity: 1 }],
      },
    });
    expect(alwaysFee.statusCode).toBe(201);
    expect((alwaysFee.json() as { order: Record<string, unknown> }).order).toMatchObject({
      currency: 'EUR',
      subtotalCents: 24900,
      shippingCents: 1200,
      totalCents: 26100,
    });

    clearFxCacheForTests();
    await app.close();
  });
});


