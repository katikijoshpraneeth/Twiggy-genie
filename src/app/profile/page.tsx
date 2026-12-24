'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { ALLERGEN_VALUES, DIET_VALUES, type Allergen, type Diet } from '@/lib/commerce/types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

interface TokenSummary {
  id: string;
  label: string;
  prefix: string;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export default function ProfilePage() {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [user, setUser] = useState<{ id: string; email: string; name: string } | null>(null);
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('Bengaluru City Centre');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [budget, setBudget] = useState(500);
  const [tokens, setTokens] = useState<TokenSummary[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAccount = useCallback(async () => {
    const meRes = await fetch('/api/auth/me');
    if (!meRes.ok) {
      setUser(null);
      return;
    }
    const data = (await meRes.json()) as {
      user: { id: string; email: string; name: string };
      profile: {
        city: string;
        address: string;
        diet: Diet;
        allergens: Allergen[];
        default_budget_rupees: number;
      };
    };
    setUser(data.user);
    setCity(data.profile.city);
    setAddress(data.profile.address);
    setDiet(data.profile.diet);
    setAllergens(data.profile.allergens);
    setBudget(data.profile.default_budget_rupees);

    const tokRes = await fetch('/api/tokens');
    if (tokRes.ok) {
      const tokData = (await tokRes.json()) as { tokens: TokenSummary[] };
      setTokens(tokData.tokens);
    }
  }, []);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        authMode === 'signup'
          ? { email, password, name: name || 'Twiggy User', city, diet, allergens }
          : { email, password }
      ),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? 'Authentication failed.');
      return;
    }
    await loadAccount();
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setTokens([]);
    setNewToken(null);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city,
        address,
        diet,
        allergens,
        default_budget_rupees: Number(budget),
      }),
    });
    if (!res.ok) {
      setError('Failed to save profile.');
      return;
    }
    setStatus('Profile saved.');
  }

  async function handleCreateToken() {
    setError(null);
    const res = await fetch('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: `Token ${new Date().toLocaleDateString()}` }),
    });
    const data = (await res.json()) as { token?: string; error?: string };
    if (!res.ok || !data.token) {
      setError(data.error ?? 'Failed to create MCP token.');
      return;
    }
    setNewToken(data.token);
    await loadAccount();
  }

  function toggleAllergen(a: Allergen) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-2xl border border-[var(--border)] bg-white p-6 shadow-sm">
          <h1 className="text-xl font-extrabold text-[var(--ink)]">
            {authMode === 'login' ? 'Sign in to Twiggy Genie' : 'Create your account'}
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Manage your diet, immutable allergens, and MCP Bearer tokens.
          </p>

          <form onSubmit={handleAuth} className="mt-5 space-y-3">
            {authMode === 'signup' && (
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
                required
              />
            )}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              className="w-full rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
              required
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (min 8 chars)"
              className="w-full rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
              minLength={8}
              required
            />
            {error && <p className="text-xs text-red-600">{error}</p>}
            <button
              type="submit"
              className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-dark)]"
            >
              {authMode === 'login' ? 'Log In' : 'Sign Up'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => setAuthMode((m) => (m === 'login' ? 'signup' : 'login'))}
            className="mt-4 w-full text-center text-xs font-medium text-[var(--accent-dark)] underline"
          >
            {authMode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Log in'}
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto grid max-w-4xl grid-cols-1 gap-6 px-4 py-8 md:grid-cols-2">
      <section className="rounded-2xl border border-[var(--border)] bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-extrabold text-[var(--ink)]">{user.name}</h1>
            <p className="text-xs text-[var(--muted)]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:bg-gray-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Log out
          </button>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--muted)]">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--muted)]">
              Delivery Address
            </label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--muted)]">Diet</label>
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value as Diet)}
              className="w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm"
            >
              {DIET_VALUES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-[var(--muted)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--safe)]" />
              Immutable Allergens
            </label>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_VALUES.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold border transition ${
                    allergens.includes(a)
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-dark)]'
                      : 'border-[var(--border)] bg-white text-[var(--muted)]'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--muted)]">
              Default Budget (₹)
            </label>
            <input
              type="number"
              min={50}
              max={50000}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm"
            />
          </div>

          {status && <p className="text-xs font-medium text-[var(--safe)]">{status}</p>}
          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <button
            type="submit"
            className="w-full rounded-xl bg-[var(--ink)] py-2.5 text-sm font-semibold text-white hover:opacity-90"
          >
            Save Safety Profile
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-white p-6 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[var(--ink)]">
            <KeyRound className="h-5 w-5 text-[var(--accent)]" />
            MCP Tokens
          </h2>
          <button
            type="button"
            onClick={() => void handleCreateToken()}
            className="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-dark)]"
          >
            Create MCP Token
          </button>
        </div>

        <p className="text-xs text-[var(--muted)]">
          Use this Bearer token in MCP Inspector, Cursor, or Claude Desktop at{' '}
          <code className="rounded bg-[var(--accent-soft)] px-1 py-0.5 font-mono text-[var(--accent-dark)]">
            /mcp
          </code>
          . Tokens are stored hashed and shown only once.
        </p>

        {newToken && (
          <div className="mt-4 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] p-3">
            <div className="text-xs font-bold text-[var(--accent-dark)]">
              Copy this token now (it will not be shown again):
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <code className="flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs">
                {newToken}
              </code>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(newToken)}
                className="rounded-lg bg-white p-1.5 text-[var(--ink)] shadow-sm"
                title="Copy token"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <ul className="mt-4 divide-y divide-[var(--border)]">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between py-2.5 text-xs">
              <div>
                <div className="font-semibold text-[var(--ink)]">{t.label}</div>
                <div className="font-mono text-[var(--muted)]">{t.prefix}…</div>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 font-semibold ${
                  t.revoked_at
                    ? 'bg-gray-100 text-gray-500'
                    : 'bg-[var(--safe-soft)] text-[var(--safe)]'
                }`}
              >
                {t.revoked_at ? 'Revoked' : 'Active'}
              </span>
            </li>
          ))}
          {tokens.length === 0 && (
            <li className="py-4 text-xs text-[var(--muted)]">No MCP tokens created yet.</li>
          )}
        </ul>
      </section>
    </main>
  );
}
