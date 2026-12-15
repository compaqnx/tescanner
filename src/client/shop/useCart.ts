import { useCallback, useEffect, useState } from 'react';
import type { Product } from '../../shared/shop';

const CART_STORAGE_KEY = 'soh.cart.v1';

export interface CartEntry {
  productId: string;
  quantity: number;
}

function loadInitialCart(): CartEntry[] {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CartEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as CartEntry).productId === 'string' &&
        typeof (item as CartEntry).quantity === 'number' &&
        (item as CartEntry).quantity >= 1 &&
        (item as CartEntry).quantity <= 25,
    );
  } catch {
    return [];
  }
}

export function useCart() {
  const [entries, setEntries] = useState<CartEntry[]>(loadInitialCart);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // ignore quota/private mode errors
    }
  }, [entries]);

  const addItem = useCallback((product: Pick<Product, 'id' | 'stock'>, qty = 1) => {
    if (product.stock < 1) return;
    setEntries((prev) => {
      const idx = prev.findIndex((item) => item.productId === product.id);
      if (idx === -1) return [...prev, { productId: product.id, quantity: Math.min(qty, product.stock, 25) }];
      return prev.map((item, i) =>
        i === idx ? { ...item, quantity: Math.min(item.quantity + qty, product.stock, 25) } : item,
      );
    });
  }, []);

  const setQuantity = useCallback((productId: string, quantity: number, maxStock = 25) => {
    if (quantity <= 0) {
      setEntries((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    setEntries((prev) =>
      prev.map((item) =>
        item.productId === productId ? { ...item, quantity: Math.min(Math.max(1, quantity), maxStock, 25) } : item,
      ),
    );
  }, []);

  const removeItem = useCallback((productId: string) => {
    setEntries((prev) => prev.filter((item) => item.productId !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setEntries([]);
  }, []);

  const totalCount = entries.reduce((sum, item) => sum + item.quantity, 0);

  return { entries, totalCount, addItem, setQuantity, removeItem, clearCart };
}
