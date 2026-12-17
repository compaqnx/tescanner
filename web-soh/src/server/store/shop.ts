/** Persistent marketplace catalog and customer order store (SQLite). */
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SAFE_LOGO_DATA_URL_RE } from '../../shared/branding.js';
import {
  computeShippingBreakdown,
  convertMoneyCents,
  ORDER_STATUSES,
  PRODUCT_CATEGORIES,
  PRODUCT_IMAGE_KEYS,
  type Order,
  type OrderItem,
  type OrderStatus,
  type PaymentMethod,
  type Product,
  type ProductCategory,
  type ProductImageKey,
  type ShopCurrency,
} from '../../shared/shop.js';
import type { Db, Row } from './db.js';

export const ProductCreateSchema = z.strictObject({
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().min(2).max(200),
  description: z.string().trim().min(2).max(2000),
  category: z.enum(PRODUCT_CATEGORIES as [ProductCategory, ...ProductCategory[]]),
  priceCents: z.number().int().min(100).max(5_000_000),
  currency: z.enum(['EUR', 'RON']).default('EUR'),
  stock: z.number().int().min(0).max(100_000),
  imageKey: z.enum(PRODUCT_IMAGE_KEYS as [ProductImageKey, ...ProductImageKey[]]).nullable().optional(),
  imageDataUrl: z
    .string()
    .max(512 * 1024)
    .refine((v) => v === '' || SAFE_LOGO_DATA_URL_RE.test(v), 'image must be PNG, JPEG or WebP data URL')
    .nullable()
    .optional(),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});

export const ProductPatchSchema = ProductCreateSchema.partial();

export const OrderCreateSchema = z.strictObject({
  customerName: z.string().trim().min(2).max(120),
  customerEmail: z.string().trim().email().max(160),
  customerPhone: z.string().trim().min(5).max(40),
  shippingAddress: z.string().trim().min(4).max(240),
  shippingCity: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().min(2).max(24),
  notes: z.string().trim().max(500).optional(),
  paymentMethod: z.enum(['cod', 'invoice']).default('cod'),
  currency: z.enum(['EUR', 'RON']).optional(),
  items: z
    .array(
      z.strictObject({
        productId: z.string().trim().min(1).max(80),
        quantity: z.number().int().min(1).max(25),
      }),
    )
    .min(1)
    .max(20),
});

export interface OrderPricingOptions {
  targetCurrency?: ShopCurrency;
  eurToRonRate?: number;
  shippingFeeEurCents?: number;
  freeShippingMinEurCents?: number;
}

export const OrderStatusPatchSchema = z.strictObject({
  status: z.enum(ORDER_STATUSES as [OrderStatus, ...OrderStatus[]]),
});

export const UserOrderUpdateSchema = z.strictObject({
  customerPhone: z.string().trim().min(5).max(40),
  shippingAddress: z.string().trim().min(4).max(240),
  shippingCity: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().min(2).max(24),
  notes: z.string().trim().max(500).nullable().optional(),
});

const INITIAL_PRODUCTS: Array<z.infer<typeof ProductCreateSchema> & { id: string; slug: string }> = [
  {
    id: 'prod-vlinker-ble',
    slug: 'ev-pro-ble-obd-adapter',
    title: 'EV Pro BLE 5.0 OBD-II Adapter',
    subtitle: 'Web Bluetooth · iOS Bluefy & Android · Hyundai / Kia / VW / Nissan',
    description:
      'Dual-mode Bluetooth Low Energy diagnostic dongle tuned for fast ISO-TP battery pack polling without dropouts. Tested directly with Sohastic EV in Chrome, Edge, and Bluefy on iOS.',
    category: 'adapters',
    priceCents: 6900,
    currency: 'EUR',
    stock: 24,
    imageKey: 'ble-adapter',
    imageDataUrl: null,
    active: true,
    sortOrder: 1,
  },
  {
    id: 'prod-canfd-usb',
    slug: 'can-fd-usbc-workshop-interface',
    title: 'CAN-FD USB-C Workshop Interface',
    subtitle: 'Web Serial 2 Mbps · 11-bit & 29-bit CAN · Machined Aluminum',
    description:
      'Zero-latency wired USB-C diagnostic interface built for inspection bays and laptop diagnostics. Supports extended 29-bit CAN frames required by VW MEB, Skoda Enyaq, and late-model EV platforms.',
    category: 'adapters',
    priceCents: 14900,
    currency: 'EUR',
    stock: 12,
    imageKey: 'usb-pro',
    imageDataUrl: null,
    active: true,
    sortOrder: 2,
  },
  {
    id: 'prod-tesla-harness',
    slug: 'tesla-diagnostic-harness-set',
    title: 'Tesla Model 3/Y & S/X Harness Set',
    subtitle: 'Dual-plug CAN bus tap · Shielded silicone · No splicing',
    description:
      'Plug-and-play diagnostic adapter harnesses connecting standard 16-pin OBD-II scanners to Tesla Model 3/Y rear console ports and pre-2021 Model S/X instrument diagnostic headers.',
    category: 'cables',
    priceCents: 4500,
    currency: 'EUR',
    stock: 18,
    imageKey: 'tesla-harness',
    imageDataUrl: null,
    active: true,
    sortOrder: 3,
  },
  {
    id: 'prod-workshop-kit',
    slug: 'complete-ev-inspection-case',
    title: 'Complete EV Inspection Case',
    subtitle: 'USB-C CAN-FD + BLE 5.0 + Tesla Harness + Foam Case',
    description:
      'Turnkey field kit for dealers, fleet inspectors, and mobile battery appraisers. Combines both wired and BLE interfaces plus vehicle-specific EV harnesses inside a custom CNC-foam hardshell case.',
    category: 'kits',
    priceCents: 24900,
    currency: 'EUR',
    stock: 7,
    imageKey: 'workshop-kit',
    imageDataUrl: null,
    active: true,
    sortOrder: 4,
  },
];

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base || 'product'}-${randomBytes(2).toString('hex')}`;
}

function mapProduct(row: Row): Product {
  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    subtitle: String(row.subtitle),
    description: String(row.description),
    category: (PRODUCT_CATEGORIES.includes(row.category as ProductCategory) ? row.category : 'adapters') as ProductCategory,
    priceCents: Number(row.price_cents),
    currency: String(row.currency || 'EUR'),
    stock: Number(row.stock),
    imageKey: row.image_key && PRODUCT_IMAGE_KEYS.includes(row.image_key as ProductImageKey) ? (row.image_key as ProductImageKey) : null,
    imageDataUrl: row.image_data_url ? String(row.image_data_url) : null,
    active: Boolean(row.active),
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapOrder(row: Row): Order {
  let items: OrderItem[] = [];
  try {
    items = JSON.parse(String(row.items_json)) as OrderItem[];
  } catch {
    items = [];
  }
  return {
    id: String(row.id),
    orderNumber: String(row.order_number),
    userId: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
    customerName: String(row.customer_name),
    customerEmail: String(row.customer_email),
    customerPhone: String(row.customer_phone),
    shippingAddress: String(row.shipping_address),
    shippingCity: String(row.shipping_city),
    postalCode: String(row.postal_code),
    notes: row.notes ? String(row.notes) : null,
    paymentMethod: (row.payment_method === 'invoice' ? 'invoice' : 'cod') as PaymentMethod,
    items,
    subtotalCents: Number(row.subtotal_cents ?? row.total_cents ?? 0),
    shippingCents: Number(row.shipping_cents ?? 0),
    totalCents: Number(row.total_cents),
    currency: String(row.currency || 'EUR'),
    fxRate: row.fx_rate === null || row.fx_rate === undefined ? null : Number(row.fx_rate),
    status: (ORDER_STATUSES.includes(row.status as OrderStatus) ? row.status : 'pending') as OrderStatus,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export class OrderValidationError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export class ShopStore {
  constructor(private readonly db: Db) {
    this.seedOnce();
  }

  private seedOnce(): void {
    const seeded = this.db.prepare("SELECT value FROM settings WHERE key = 'shop_seeded'").get() as { value: string } | undefined;
    if (seeded) {
      this.db
        .prepare("UPDATE products SET description = REPLACE(REPLACE(description, 'TeScanner', 'Sohastic EV'), 'EVxScanner', 'Sohastic EV') WHERE description LIKE '%TeScanner%' OR description LIKE '%EVxScanner%'")
        .run();
      return;
    }
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number }).n;
    const now = Date.now();
    this.db.exec('BEGIN');
    try {
      if (count === 0) {
        const insert = this.db.prepare(
          `INSERT INTO products (id, slug, title, subtitle, description, category, price_cents, currency, stock, image_key, image_data_url, active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const item of INITIAL_PRODUCTS) {
          insert.run(
            item.id,
            item.slug,
            item.title,
            item.subtitle,
            item.description,
            item.category,
            item.priceCents,
            item.currency,
            item.stock,
            item.imageKey ?? null,
            item.imageDataUrl ?? null,
            item.active ? 1 : 0,
            item.sortOrder,
            now,
            now,
          );
        }
      }
      this.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_seeded', '1')").run();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  listProducts(options: { includeInactive?: boolean; category?: string } = {}): Product[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (!options.includeInactive) where.push('active = 1');
    if (options.category && PRODUCT_CATEGORIES.includes(options.category as ProductCategory)) {
      where.push('category = ?');
      args.push(options.category);
    }
    const sql = `SELECT * FROM products ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sort_order ASC, created_at DESC`;
    const rows = this.db.prepare(sql).all(...args) as Row[];
    return rows.map(mapProduct);
  }

  getProduct(id: string): Product | null {
    const row = this.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Row | undefined;
    return row ? mapProduct(row) : null;
  }

  createProduct(input: z.infer<typeof ProductCreateSchema>): Product {
    const now = Date.now();
    const id = `prod-${randomBytes(5).toString('hex')}`;
    const slug = slugify(input.title);
    this.db
      .prepare(
        `INSERT INTO products (id, slug, title, subtitle, description, category, price_cents, currency, stock, image_key, image_data_url, active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        slug,
        input.title,
        input.subtitle,
        input.description,
        input.category,
        input.priceCents,
        input.currency,
        input.stock,
        input.imageKey ?? null,
        input.imageDataUrl || null,
        input.active ? 1 : 0,
        input.sortOrder,
        now,
        now,
      );
    return this.getProduct(id)!;
  }

  updateProduct(id: string, patch: z.infer<typeof ProductPatchSchema>): Product | null {
    const existing = this.getProduct(id);
    if (!existing) return null;
    const now = Date.now();
    const next: Product = {
      ...existing,
      ...patch,
      imageKey: patch.imageKey !== undefined ? patch.imageKey : existing.imageKey,
      imageDataUrl: patch.imageDataUrl !== undefined ? patch.imageDataUrl || null : existing.imageDataUrl,
      updatedAt: now,
    };
    this.db
      .prepare(
        `UPDATE products
         SET title = ?, subtitle = ?, description = ?, category = ?, price_cents = ?, currency = ?, stock = ?, image_key = ?, image_data_url = ?, active = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.title,
        next.subtitle,
        next.description,
        next.category,
        next.priceCents,
        next.currency,
        next.stock,
        next.imageKey,
        next.imageDataUrl,
        next.active ? 1 : 0,
        next.sortOrder,
        now,
        id,
      );
    return this.getProduct(id);
  }

  deleteProduct(id: string): boolean {
    const result = this.db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return result.changes > 0;
  }

  createOrder(
    input: z.infer<typeof OrderCreateSchema>,
    userId: number | null,
    pricing: OrderPricingOptions = {},
  ): Order {
    // Merge duplicate productIds in the cart payload.
    const merged = new Map<string, number>();
    for (const line of input.items) {
      merged.set(line.productId, (merged.get(line.productId) ?? 0) + line.quantity);
    }

    const now = Date.now();
    const id = randomUUID();
    const day = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
    const orderNumber = `ORD-${day}-${randomBytes(2).toString('hex').toUpperCase()}`;
    const orderCurrency: ShopCurrency = input.currency ?? pricing.targetCurrency ?? 'EUR';
    const eurToRonRate =
      typeof pricing.eurToRonRate === 'number' && Number.isFinite(pricing.eurToRonRate) && pricing.eurToRonRate > 0
        ? pricing.eurToRonRate
        : 5.35;
    const shippingFeeEurCents = Math.max(0, Math.round(pricing.shippingFeeEurCents ?? 0));
    const freeShippingMinEurCents = Math.max(0, Math.round(pricing.freeShippingMinEurCents ?? 0));

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const items: OrderItem[] = [];
      let subtotalCents = 0;
      let anyConverted = false;

      const selectProd = this.db.prepare('SELECT * FROM products WHERE id = ? AND active = 1');
      const decrementStock = this.db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND active = 1 AND stock >= ?');

      for (const [productId, quantity] of merged.entries()) {
        const row = selectProd.get(productId) as Row | undefined;
        if (!row) throw new OrderValidationError(400, `Product unavailable: ${productId}`);
        const product = mapProduct(row);
        if (product.currency !== orderCurrency && product.currency !== 'EUR' && product.currency !== 'RON') {
          throw new OrderValidationError(400, `Unsupported currency conversion from ${product.currency} to ${orderCurrency}`);
        }

        const updated = decrementStock.run(quantity, now, productId, quantity);
        if (updated.changes === 0) {
          throw new OrderValidationError(409, `Insufficient stock for "${product.title}"`);
        }

        const unitPriceCents = convertMoneyCents(product.priceCents, product.currency, orderCurrency, eurToRonRate);
        if (product.currency !== orderCurrency) anyConverted = true;
        const lineTotalCents = unitPriceCents * quantity;
        subtotalCents += lineTotalCents;
        items.push({
          productId: product.id,
          title: product.title,
          unitPriceCents,
          quantity,
          lineTotalCents,
        });
      }

      const breakdown = computeShippingBreakdown(
        subtotalCents,
        orderCurrency,
        eurToRonRate,
        shippingFeeEurCents,
        freeShippingMinEurCents,
      );
      const fxRate = orderCurrency === 'RON' || anyConverted ? eurToRonRate : null;

      this.db
        .prepare(
          `INSERT INTO orders (id, order_number, user_id, customer_name, customer_email, customer_phone, shipping_address, shipping_city, postal_code, notes, payment_method, items_json, subtotal_cents, shipping_cents, total_cents, currency, fx_rate, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .run(
          id,
          orderNumber,
          userId,
          input.customerName,
          input.customerEmail,
          input.customerPhone,
          input.shippingAddress,
          input.shippingCity,
          input.postalCode,
          input.notes ?? null,
          input.paymentMethod,
          JSON.stringify(items),
          breakdown.subtotalCents,
          breakdown.shippingCents,
          breakdown.totalCents,
          orderCurrency,
          fxRate,
          now,
          now,
        );

      this.db.exec('COMMIT');
      return this.getOrder(id)!;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getOrder(id: string): Order | null {
    const row = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Row | undefined;
    return row ? mapOrder(row) : null;
  }

  listOrders(options: { status?: string; q?: string; limit?: number; offset?: number } = {}): { items: Order[]; total: number } {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (options.status && ORDER_STATUSES.includes(options.status as OrderStatus)) {
      where.push('status = ?');
      args.push(options.status);
    }
    if (options.q?.trim()) {
      const pattern = `%${options.q.trim()}%`;
      where.push('(order_number LIKE ? OR customer_name LIKE ? OR customer_email LIKE ?)');
      args.push(pattern, pattern, pattern);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM orders ${clause}`).get(...args) as { n: number }).n;
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const offset = Math.max(options.offset ?? 0, 0);
    const rows = this.db.prepare(`SELECT * FROM orders ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as Row[];
    return { items: rows.map(mapOrder), total };
  }

  listOrdersByUser(userId: number): Order[] {
    const rows = this.db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(userId) as Row[];
    return rows.map(mapOrder);
  }

  updateOrderStatus(id: string, status: OrderStatus): Order | null {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Row | undefined;
      if (!row) {
        this.db.exec('ROLLBACK');
        return null;
      }
      const existing = mapOrder(row);
      if (existing.status === status) {
        this.db.exec('ROLLBACK');
        return existing;
      }

      // Restore reserved stock when cancelling, or reserve again if reopening.
      if (existing.status !== 'cancelled' && status === 'cancelled') {
        const restock = this.db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?');
        for (const item of existing.items) {
          restock.run(item.quantity, now, item.productId);
        }
      } else if (existing.status === 'cancelled' && status !== 'cancelled') {
        const reserve = this.db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?');
        for (const item of existing.items) {
          const res = reserve.run(item.quantity, now, item.productId, item.quantity);
          if (res.changes === 0) throw new OrderValidationError(409, `Insufficient stock to reopen order for "${item.title}"`);
        }
      }

      this.db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
      this.db.exec('COMMIT');
      return this.getOrder(id);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Allows the owning user to adjust shipping details only while the order is still pending. */
  updateUserOrderDetails(id: string, userId: number, patch: z.infer<typeof UserOrderUpdateSchema>): Order | null {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Row | undefined;
      if (!row || Number(row.user_id) !== userId) {
        this.db.exec('ROLLBACK');
        return null;
      }
      const existing = mapOrder(row);
      if (existing.status !== 'pending') {
        throw new OrderValidationError(409, 'Delivery details can only be edited while the order is pending');
      }
      this.db
        .prepare(
          `UPDATE orders
           SET customer_phone = ?, shipping_address = ?, shipping_city = ?, postal_code = ?, notes = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        )
        .run(
          patch.customerPhone,
          patch.shippingAddress,
          patch.shippingCity,
          patch.postalCode,
          patch.notes === undefined ? existing.notes : patch.notes || null,
          now,
          id,
          userId,
        );
      this.db.exec('COMMIT');
      return this.getOrder(id);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Allows the owning user to cancel pending or confirmed orders safely before shipment and restocks items. */
  cancelUserOrder(id: string, userId: number): Order | null {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Row | undefined;
      if (!row || Number(row.user_id) !== userId) {
        this.db.exec('ROLLBACK');
        return null;
      }
      const existing = mapOrder(row);
      if (existing.status === 'shipped') {
        throw new OrderValidationError(409, 'Shipped orders cannot be cancelled online');
      }
      if (existing.status === 'cancelled') {
        throw new OrderValidationError(409, 'Order is already cancelled');
      }

      const restock = this.db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?');
      for (const item of existing.items) {
        restock.run(item.quantity, now, item.productId);
      }
      this.db.prepare("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ?").run(now, id, userId);
      this.db.exec('COMMIT');
      return this.getOrder(id);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
