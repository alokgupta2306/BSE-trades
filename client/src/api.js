const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

export function getApiBaseUrl() {
  return API_BASE;
}

export async function fetchInitialTrades({ page = 1, limit = 25, search = "" } = {}) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (search && search.trim()) {
    params.set("search", search.trim());
  }

  const res = await fetch(`${API_BASE}/api/trades?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Failed to load trades (${res.status})`);
  }
  return res.json();
}

export async function fetchCurrentPull() {
  const res = await fetch(`${API_BASE}/api/pulls/current`);
  if (!res.ok) {
    throw new Error(`Failed to load pull status (${res.status})`);
  }
  return res.json();
}

export async function triggerPullNow(delaySeconds = null) {
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  };
  if (delaySeconds !== null && delaySeconds !== undefined) {
    options.body = JSON.stringify({ delaySeconds });
  }

  const res = await fetch(`${API_BASE}/api/pulls`, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Failed to start pull (${res.status})`);
  }
  return data;
}