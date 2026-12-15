/**
 * Public & account marketplace API routes.
 *
 *   GET  /api/shop/products    active catalog items
 *   POST /api/shop/orders      validate stock/prices on server and place order
 *   GET  /api/shop/my-orders   authenticated user's past orders
 */
import type { FastifyInstance } from 'fastify';
import type { Context } from '../context.js';
import { OrderCreateSchema, OrderValidationError, UserOrderUpdateSchema } from '../store/shop.js';
import { resolveShopPricingContext } from '../utils/fx.js';
import { shopVisitorCountry } from '../utils/geo.js';

export function registerShopRoutes(app: FastifyInstance, ctx: Context): void {
  const { store } = ctx;

  const ensureShopEnabled = (reply: { code: (s: number) => { send: (b: unknown) => unknown } }) => {
    if (!store.settings.get().shopEnabled) {
      reply.code(404).send({ error: 'marketplace unavailable' });
      return false;
    }
    return true;
  };

  app.get('/api/shop/products', async (request, reply) => {
    if (!ensureShopEnabled(reply)) return;
    const query = request.query as { category?: string; tz?: string } | undefined;
    const tz = typeof query?.tz === 'string' ? query.tz.slice(0, 64) : undefined;
    const visitorCountry = shopVisitorCountry(request.headers, request.ip, tz);
    const defaultCurrency = visitorCountry === 'RO' ? 'RON' : 'EUR';
    const pricing = await resolveShopPricingContext(store, ctx.config);
    return {
      items: store.shop.listProducts({ includeInactive: false, category: query?.category }),
      visitorCountry,
      config: {
        defaultCurrency,
        eurToRonRate: pricing.eurToRonRate,
        fxMode: pricing.fxMode,
        fxSource: pricing.fxSource,
        fxUpdatedAt: pricing.fxUpdatedAt,
        bnrDate: pricing.bnrDate,
        shippingFeeEurCents: pricing.shippingFeeEurCents,
        freeShippingMinEurCents: pricing.freeShippingMinEurCents,
      },
    };
  });

  app.post('/api/shop/orders', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!ensureShopEnabled(reply)) return;
    const settings = store.settings.get();
    if (settings.maintenance) {
      return reply.code(503).send({ error: 'maintenance', message: settings.maintenanceMessage || 'maintenance' });
    }
    const parsed = OrderCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid order',
        issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }
    const caller = ctx.caller(request);
    const visitorCountry = shopVisitorCountry(request.headers, request.ip);
    const fallbackCurrency = visitorCountry === 'RO' ? 'RON' : 'EUR';
    const pricing = await resolveShopPricingContext(store, ctx.config);

    try {
      const order = store.shop.createOrder(parsed.data, caller.user?.id ?? null, {
        targetCurrency: parsed.data.currency ?? fallbackCurrency,
        eurToRonRate: pricing.eurToRonRate,
        shippingFeeEurCents: pricing.shippingFeeEurCents,
        freeShippingMinEurCents: pricing.freeShippingMinEurCents,
      });
      ctx.log(request, {
        level: 'info',
        type: 'shop.order',
        message: `Order placed: ${order.orderNumber} (${order.items.reduce((sum, i) => sum + i.quantity, 0)} items)`,
        data: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          subtotalCents: order.subtotalCents,
          shippingCents: order.shippingCents,
          totalCents: order.totalCents,
          currency: order.currency,
        },
      });
      return reply.code(201).send({ order });
    } catch (error) {
      if (error instanceof OrderValidationError) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      throw error;
    }
  });

  app.get('/api/shop/my-orders', async (request, reply) => {
    if (!ensureShopEnabled(reply)) return;
    const caller = ctx.caller(request);
    if (!caller.user) return reply.code(401).send({ error: 'sign in required' });
    return { items: store.shop.listOrdersByUser(caller.user.id) };
  });

  app.patch('/api/shop/my-orders/:id', async (request, reply) => {
    if (!ensureShopEnabled(reply)) return;
    const caller = ctx.caller(request);
    if (!caller.user) return reply.code(401).send({ error: 'sign in required' });
    const parsed = UserOrderUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid order update',
        issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }
    const id = (request.params as { id: string }).id;
    try {
      const updated = store.shop.updateUserOrderDetails(id, caller.user.id, parsed.data);
      if (!updated) return reply.code(404).send({ error: 'order not found' });
      ctx.log(request, {
        level: 'info',
        type: 'shop.orderUpdatedByUser',
        message: `Delivery details updated by customer for ${updated.orderNumber}`,
        data: { orderId: updated.id, orderNumber: updated.orderNumber },
      });
      return { order: updated };
    } catch (error) {
      if (error instanceof OrderValidationError) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post('/api/shop/my-orders/:id/cancel', async (request, reply) => {
    if (!ensureShopEnabled(reply)) return;
    const caller = ctx.caller(request);
    if (!caller.user) return reply.code(401).send({ error: 'sign in required' });
    const id = (request.params as { id: string }).id;
    try {
      const updated = store.shop.cancelUserOrder(id, caller.user.id);
      if (!updated) return reply.code(404).send({ error: 'order not found' });
      ctx.log(request, {
        level: 'info',
        type: 'shop.orderCancelledByUser',
        message: `Order cancelled by customer: ${updated.orderNumber}`,
        data: { orderId: updated.id, orderNumber: updated.orderNumber },
      });
      return { order: updated };
    } catch (error) {
      if (error instanceof OrderValidationError) {
        return reply.code(error.statusCode).send({ error: error.message });
      }
      throw error;
    }
  });
}
