'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTrace?: { name: string; status: string; detail: string }[];
}

interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price_rupees: number;
  line_total_rupees: number;
  veg_type: string;
  jain_friendly: boolean;
}

interface CartData {
  restaurant: { id: string; name: string; city: string; rating: number } | null;
  items: CartItem[];
  total_rupees: number;
  eta_minutes: number | null;
  default_budget_rupees: number;
  over_budget_by_rupees: number;
  requires_high_value_confirmation: boolean;
}

interface PreviewData {
  confirmation_id: string;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: CartItem[];
  total_rupees: number;
  budget_cap_rupees: number;
  within_budget: boolean;
  over_budget_by_rupees: number;
  eta_minutes: number;
  address_snapshot: string;
  requires_high_value_confirmation: boolean;
  warning?: string;
}

interface OrderData {
  order_id: string;
  status: string;
  can_cancel: boolean;
  restaurant_name: string;
  total_rupees: number;
  eta_minutes: number;
  events: { status: string; at: string; note: string }[];
}

export default function HomePage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Hi! I am Genie, your Twiggy assistant. Tell me what you are craving — e.g. "something spicy under ₹300 in 30 minutes" — and I will apply your diet & allergen safety profile automatically.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartData | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [highValueStep, setHighValueStep] = useState(false);
  const [activeOrder, setActiveOrder] = useState<OrderData | null>(null);
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [signedOut, setSignedOut] = useState(false);

  const refreshCart = useCallback(async () => {
    const res = await fetch('/api/cart');
    if (res.status === 401) {
      setSignedOut(true);
      return;
    }
    if (res.ok) {
      setSignedOut(false);
      setCart((await res.json()) as CartData);
    }
  }, []);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  // Live SSE order tracking
  useEffect(() => {
    if (!activeOrder?.order_id) return;
    if (activeOrder.status === 'DELIVERED' || activeOrder.status === 'CANCELLED') return;

    const es = new EventSource(`/api/orders/${activeOrder.order_id}/stream`);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as OrderData & { error?: string };
        if (!data.error) setActiveOrder(data);
      } catch {
        // ignore malformed chunk
      }
    };
    es.onerror = () => es.close();
    return () => es.close();
  }, [activeOrder?.order_id, activeOrder?.status]);

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || loading) return;
    setError(null);
    setInput('');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setLoading(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
          pendingPreview: preview
            ? {
                confirmationId: preview.confirmation_id,
                totalRupees: preview.total_rupees,
                requiresHighValueConfirmation: preview.requires_high_value_confirmation,
                highValueAcknowledged: highValueStep,
                shownInTurnIndex: Math.max(1, nextMessages.filter((m) => m.role === 'user').length - 1),
              }
            : null,
        }),
      });

      if (res.status === 401) {
        setSignedOut(true);
        throw new Error('Please sign in on the Profile page to chat with Genie.');
      }
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `Request failed (${res.status}).`);
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      const assistantId = `a_${Date.now()}`;
      let acc = '';
      setMessages((prev) => [...prev, { id: assistantId, role: 'assistant', content: '' }]);

      if (reader) {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m))
          );
        }
      }
      await refreshCart();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRemoveItem(dishId: string) {
    const res = await fetch('/api/cart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dish_id: dishId, quantity: 0 }),
    });
    if (res.ok) {
      setPreview(null);
      setHighValueStep(false);
      setCart((await res.json()) as CartData);
    }
  }

  async function handlePreviewOrder() {
    setError(null);
    const res = await fetch('/api/orders/preview', { method: 'POST' });
    const data = (await res.json()) as PreviewData & { message?: string };
    if (!res.ok) {
      setError(data.message ?? 'Could not create order preview.');
      return;
    }
    setPreview(data);
    setHighValueStep(false);
  }

  async function handleConfirmOrder() {
    if (!preview) return;
    if (preview.requires_high_value_confirmation && !highValueStep) {
      setHighValueStep(true);
      return;
    }

    setError(null);
    const res = await fetch('/api/orders/place', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirmation_id: preview.confirmation_id,
        confirm_high_value: preview.requires_high_value_confirmation ? true : undefined,
      }),
    });
    const data = (await res.json()) as OrderData & { message?: string };
    if (!res.ok) {
      setError(data.message ?? 'Could not place order.');
      return;
    }
    setPreview(null);
    setHighValueStep(false);
    setActiveOrder(data);
    await refreshCart();
  }

  async function handleCancelOrder() {
    if (!activeOrder) return;
    const res = await fetch(`/api/orders/${activeOrder.order_id}/cancel`, { method: 'POST' });
    const data = (await res.json()) as OrderData & { message?: string };
    if (!res.ok) {
      setError(data.message ?? 'Cannot cancel order.');
      return;
    }
    setActiveOrder(data);
  }

  return (
    <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-12 sm:px-6">
      {/* Chat Column */}
      <section className="flex h-[calc(100vh-8rem)] min-h-[540px] flex-col rounded-2xl border border-[var(--border)] bg-white shadow-sm lg:col-span-8">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[var(--accent)]" />
            <h1 className="font-bold text-[var(--ink)]">Chat with Genie</h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--safe-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--safe)]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Safety Guards Active
          </span>
        </div>

        {signedOut && (
          <div className="m-4 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3.5 text-sm">
            Sign in or create an account on the{' '}
            <Link href="/profile" className="font-semibold text-[var(--accent-dark)] underline">
              Profile page
            </Link>{' '}
            to chat, manage your diet/allergens, and generate MCP tokens.
          </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[#f7f1ea] text-[var(--ink)]'
                }`}
              >
                {m.content || (loading && m.role === 'assistant' ? 'Thinking...' : '')}
              </div>

              {m.toolTrace && m.toolTrace.length > 0 && (
                <div className="mt-1.5 max-w-[85%] rounded-xl border border-[var(--border)] bg-white text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedTrace((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                    }
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 font-medium text-[var(--muted)]"
                  >
                    <span>Tool trace ({m.toolTrace.length})</span>
                    {expandedTrace[m.id] ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {expandedTrace[m.id] && (
                    <div className="border-t border-[var(--border)] px-3 py-2 space-y-1">
                      {m.toolTrace.map((t, idx) => (
                        <div key={idx} className="font-mono text-[11px] text-[var(--muted)]">
                          <strong>{t.name}</strong> [{t.status}]: {t.detail}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {error && (
          <div className="mx-5 mb-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <form
          onSubmit={sendMessage}
          className="flex items-center gap-2 border-t border-[var(--border)] p-3.5"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Try: "spicy veg under ₹300 in 30 minutes, no peanuts"'
            className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-dark)] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send
          </button>
        </form>
      </section>

      {/* Right Column: Live Cart, Preview Card, SSE Tracking */}
      <aside className="space-y-4 lg:col-span-4">
        {/* Live Cart Panel */}
        <div className="rounded-2xl border border-[var(--border)] bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-bold text-[var(--ink)]">
              <ShoppingBag className="h-4 w-4 text-[var(--accent)]" />
              Live Cart
            </h2>
            {cart?.eta_minutes && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)]">
                <Clock className="h-3.5 w-3.5" />
                {cart.eta_minutes} min
              </span>
            )}
          </div>

          {!cart || cart.items.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">Your cart is empty.</p>
          ) : (
            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                {cart.restaurant?.name}
              </div>
              <ul className="divide-y divide-[var(--border)]">
                {cart.items.map((item) => (
                  <li key={item.dish_id} className="flex items-center justify-between py-2 text-sm">
                    <div>
                      <div className="font-medium">
                        {item.quantity}× {item.name}
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        ₹{item.unit_price_rupees} each
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">₹{item.line_total_rupees}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveItem(item.dish_id)}
                        className="text-[var(--muted)] hover:text-red-600"
                        title="Remove item"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between border-t border-[var(--border)] pt-2.5 text-sm font-bold">
                <span>Total</span>
                <span>₹{cart.total_rupees}</span>
              </div>
              {cart.over_budget_by_rupees > 0 && (
                <p className="rounded-lg bg-[var(--warn-soft)] px-2.5 py-1.5 text-xs text-[var(--warn)]">
                  Exceeds default budget (₹{cart.default_budget_rupees}) by ₹
                  {cart.over_budget_by_rupees}.
                </p>
              )}
              <button
                type="button"
                onClick={() => void handlePreviewOrder()}
                className="w-full rounded-xl bg-[var(--ink)] py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
              >
                Preview Order
              </button>
            </div>
          )}
        </div>

        {/* Order Preview Card */}
        {preview && (
          <div className="rounded-2xl border-2 border-[var(--accent)] bg-white p-4 shadow-sm">
            <h3 className="font-bold text-[var(--ink)]">Confirm Order Preview</h3>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {preview.restaurant.name} · ETA {preview.eta_minutes} min
            </p>
            <p className="text-xs text-[var(--muted)]">To: {preview.address_snapshot}</p>
            <div className="mt-3 flex items-center justify-between text-sm font-bold">
              <span>Total</span>
              <span>₹{preview.total_rupees}</span>
            </div>

            {preview.warning && (
              <p className="mt-2 rounded-lg bg-[var(--warn-soft)] p-2 text-xs text-[var(--warn)]">
                {preview.warning}
              </p>
            )}

            {highValueStep && (
              <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs font-medium text-amber-900">
                Second check required: This order is ₹{preview.total_rupees} (over ₹2,000). Click
                &quot;Confirm High-Value Order&quot; to place it.
              </p>
            )}

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => void handleConfirmOrder()}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[var(--accent)] py-2 text-sm font-semibold text-white hover:bg-[var(--accent-dark)]"
              >
                <CheckCircle2 className="h-4 w-4" />
                {highValueStep ? 'Confirm High-Value' : 'Confirm'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setHighValueStep(false);
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--muted)] hover:bg-gray-50"
              >
                <XCircle className="h-4 w-4" />
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Live SSE Order Tracking */}
        {activeOrder && (
          <div className="rounded-2xl border border-[var(--border)] bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-[var(--ink)]">Live Order Status</h3>
              <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent-dark)]">
                {activeOrder.status}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {activeOrder.order_id} · {activeOrder.restaurant_name} · ₹{activeOrder.total_rupees}
            </p>
            <ol className="mt-3 space-y-2 border-l-2 border-[var(--border)] pl-3">
              {activeOrder.events.map((ev, i) => (
                <li key={i} className="text-xs">
                  <div className="font-semibold text-[var(--ink)]">{ev.status}</div>
                  <div className="text-[var(--muted)]">{ev.note}</div>
                </li>
              ))}
            </ol>
            {activeOrder.can_cancel && (
              <button
                type="button"
                onClick={() => void handleCancelOrder()}
                className="mt-3 w-full rounded-xl border border-red-200 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
              >
                Cancel Order
              </button>
            )}
          </div>
        )}
      </aside>
    </main>
  );
}
