import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchCurrentPull,
  fetchInitialTrades,
  getApiBaseUrl,
  triggerPullNow,
} from "./api";

const IST_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "medium",
});

function formatIST(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return IST_FORMATTER.format(d);
}

function formatDuration(seconds) {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

export default function App() {
  const [trades, setTrades] = useState([]);
  const [totalTrades, setTotalTrades] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState("tradeTimestamp");
  const [sortDir, setSortDir] = useState("desc");

  const [pull, setPull] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pullingNow, setPullingNow] = useState(false);
  const [streamState, setStreamState] = useState("connecting");
  const [bannerError, setBannerError] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const [highlightedIds, setHighlightedIds] = useState(new Set());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const lastBatchRef = useRef(0);
  const eventSourceRef = useRef(null);
  const reconnectTimerRef = useRef(null);

  function showToast(msg) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? "" : prev));
    }, 4500);
  }

  function highlightRows(tradeIds) {
    if (!Array.isArray(tradeIds) || tradeIds.length === 0) return;
    setHighlightedIds((prev) => {
      const next = new Set(prev);
      tradeIds.forEach((id) => next.add(id));
      return next;
    });

    setTimeout(() => {
      setHighlightedIds((prev) => {
        const next = new Set(prev);
        tradeIds.forEach((id) => next.delete(id));
        return next;
      });
    }, 5000);
  }

  async function loadInitialData() {
    setLoading(true);
    setBannerError("");
    try {
      const [tradesData, statusData] = await Promise.all([
        fetchInitialTrades({ page: 1, limit: 200, search: "" }),
        fetchCurrentPull(),
      ]);

      const initialTrades = tradesData.trades || [];
      setTrades(initialTrades);
      setTotalTrades(
        typeof statusData.totalTrades === "number"
          ? statusData.totalTrades
          : tradesData.total || initialTrades.length
      );
      lastBatchRef.current = tradesData.latestBatchSeq || 0;
      setPull(statusData.pull || null);
    } catch (err) {
      setBannerError(err.message || "Failed to load initial trades");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (!pull || pull.status !== "running" || !pull.requestedAt) {
      setElapsedSeconds(0);
      return;
    }

    const startMs = new Date(pull.requestedAt).getTime();
    const updateElapsed = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };

    updateElapsed();
    const timer = setInterval(updateElapsed, 1000);
    return () => clearInterval(timer);
  }, [pull]);

  useEffect(() => {
    let disposed = false;

    function connectStream() {
      if (disposed) return;

      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }

      setStreamState((prev) => (prev === "live" ? "reconnecting" : "connecting"));

      const baseUrl = getApiBaseUrl();
      const afterBatch = lastBatchRef.current;
      const streamUrl = `${baseUrl}/api/stream?afterBatch=${encodeURIComponent(afterBatch)}`;
      const es = new EventSource(streamUrl);
      eventSourceRef.current = es;

      es.onopen = () => {
        if (!disposed) {
          setStreamState("live");
        }
      };

      es.addEventListener("pull-started", (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.pull) {
            setPull(data.pull);
            setBannerError("");
          }
        } catch {
          // ignore malformed event payload
        }
      });

      es.addEventListener("trades-added", (event) => {
        try {
          const data = JSON.parse(event.data);
          const incomingTrades = Array.isArray(data.trades) ? data.trades : [];
          const nextBatch = Number(data.batchSeq);

          if (Number.isFinite(nextBatch) && nextBatch > lastBatchRef.current) {
            lastBatchRef.current = nextBatch;
          }

          if (data.pull) {
            setPull(data.pull);
          }

          if (incomingTrades.length > 0) {
            setTrades((prev) => {
              const existingIds = new Set(prev.map((t) => t.tradeId));
              const trulyNew = incomingTrades.filter((t) => !existingIds.has(t.tradeId));
              if (trulyNew.length === 0) return prev;

              highlightRows(trulyNew.map((t) => t.tradeId));
              setTotalTrades((count) => count + trulyNew.length);
              setPage(1);
              showToast(`${trulyNew.length} new trades added`);
              return [...trulyNew, ...prev];
            });
          } else if (typeof data.count === "number" && data.count > 0) {
            showToast(`${data.count} new trades added`);
          }
        } catch {
          // ignore malformed event payload
        }
      });

      es.addEventListener("pull-failed", (event) => {
        try {
          const data = JSON.parse(event.data);
          setBannerError(data.error || "Pull failed");
          setPull((prev) =>
            prev && prev.jobId === data.jobId
              ? { ...prev, status: "failed", error: data.error || "Pull failed" }
              : prev
          );
        } catch {
          setBannerError("Pull failed");
        }
      });

      es.onerror = () => {
        if (disposed) return;
        setStreamState("reconnecting");
        es.close();

        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          connectStream();
        }, 1200);
      };
    }

    connectStream();

    return () => {
      disposed = true;
      clearTimeout(reconnectTimerRef.current);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, []);

  async function handlePullNow() {
    if (pullingNow || pull?.status === "running") return;
    setPullingNow(true);
    setBannerError("");
    try {
      const res = await triggerPullNow();
      if (res.pull) {
        setPull(res.pull);
      }
      if (res.alreadyRunning) {
        showToast("A pull is already running");
      } else {
        showToast("Pull started");
      }
    } catch (err) {
      setBannerError(err.message || "Could not start pull");
    } finally {
      setPullingNow(false);
    }
  }

  function handleSort(field) {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("desc");
    }
  }

  function sortIndicator(field) {
    if (sortField !== field) return "↕";
    return sortDir === "asc" ? "↑" : "↓";
  }

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? trades.filter(
          (t) =>
            String(t.symbol || "").toLowerCase().includes(q) ||
            String(t.client || "").toLowerCase().includes(q) ||
            String(t.tradeId || "").toLowerCase().includes(q)
        )
      : [...trades];

    list.sort((a, b) => {
      let valA = a[sortField];
      let valB = b[sortField];

      if (sortField === "value") {
        valA = (Number(a.quantity) || 0) * (Number(a.price) || 0);
        valB = (Number(b.quantity) || 0) * (Number(b.price) || 0);
      } else if (sortField === "tradeTimestamp") {
        valA = new Date(a.tradeTimestamp).getTime() || 0;
        valB = new Date(b.tradeTimestamp).getTime() || 0;
      } else if (typeof valA === "number" || typeof valB === "number") {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      } else {
        valA = String(valA || "").toLowerCase();
        valB = String(valB || "").toLowerCase();
      }

      if (valA < valB) return sortDir === "asc" ? -1 : 1;
      if (valA > valB) return sortDir === "asc" ? 1 : -1;
      return 0;
    });

    return list;
  }, [trades, search, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / limit));
  const safePage = Math.min(page, totalPages);
  const visibleRows = filteredAndSorted.slice((safePage - 1) * limit, safePage * limit);

  const isPullRunning = pull?.status === "running";
  const lastPullCount = pull?.newTradesInserted ?? 0;
  const lastPullTime = pull?.completedAt || pull?.requestedAt || null;

  const bannerModifier = bannerError
    ? "status-banner--error"
    : pull?.status === "running"
    ? "status-banner--running"
    : pull?.status === "failed"
    ? "status-banner--error"
    : pull?.status === "completed"
    ? "status-banner--completed"
    : "";

  const isLive = streamState === "live";

  return (
    <div className="dashboard-shell">
      <div className="dashboard-container">
        <header className="dashboard-header">
          <div className="header-left">
            <div>
              <h1 className="dashboard-title">BSE Trades Dashboard</h1>
              <p className="dashboard-subtitle">Real-time exchange trade ingestion &amp; IST ledger</p>
            </div>
            <span
              className={`stream-badge ${
                isLive ? "stream-badge--live" : "stream-badge--reconnecting"
              }`}
            >
              <span className="stream-dot" />
              {isLive ? "Live" : "Reconnecting"}
            </span>
          </div>

          <button
            type="button"
            onClick={handlePullNow}
            disabled={isPullRunning || pullingNow}
            className="btn-primary"
          >
            {isPullRunning ? "Pull running..." : pullingNow ? "Starting..." : "Pull now"}
          </button>
        </header>

        <section className={`status-banner ${bannerModifier}`}>
          {bannerError ? (
            <span>Pull error: {bannerError}</span>
          ) : !pull ? (
            <span>Status: Idle (no pull recorded yet)</span>
          ) : pull.status === "running" ? (
            <>
              <span>
                <strong>Pull in progress</strong> ({pull.jobId}) — started at{" "}
                {formatIST(pull.requestedAt)}, expected by {formatIST(pull.expectedAt)}
              </span>
              <span className="elapsed-pill">Elapsed: {formatDuration(elapsedSeconds)}</span>
            </>
          ) : pull.status === "failed" ? (
            <span>
              <strong>Last pull failed</strong> ({pull.jobId}): {pull.error || "Unknown error"}
            </span>
          ) : (
            <span>
              <strong>Last pull completed</strong> ({pull.jobId}) at {formatIST(pull.completedAt)} —{" "}
              {pull.newTradesInserted ?? 0} new trades added (received {pull.tradesReceived ?? 0})
            </span>
          )}
        </section>

        {toastMessage && <div className="toast-banner">{toastMessage}</div>}

        <section className="stats-grid">
          <div className="stat-card">
            <div className="stat-label">Total Trades</div>
            <div className="stat-value">{totalTrades.toLocaleString("en-IN")}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Trades in Last Pull</div>
            <div className="stat-value">{Number(lastPullCount).toLocaleString("en-IN")}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Last Pull Time (IST)</div>
            <div className="stat-value stat-value--time">{formatIST(lastPullTime)}</div>
          </div>
        </section>

        <section className="toolbar-row">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by symbol, client, or trade ID..."
            className="search-input"
          />
          <div className="meta-note">
            Showing {visibleRows.length} of {filteredAndSorted.length} loaded trades · All times in IST
          </div>
        </section>

        <section className="table-card">
          {loading ? (
            <div className="empty-state">Loading stored trades...</div>
          ) : visibleRows.length === 0 ? (
            <div className="empty-state">No trades found.</div>
          ) : (
            <table className="trades-table">
              <thead>
                <tr>
                  <th className="sortable-th" onClick={() => handleSort("tradeId")}>
                    Trade ID {sortIndicator("tradeId")}
                  </th>
                  <th className="sortable-th" onClick={() => handleSort("client")}>
                    Client {sortIndicator("client")}
                  </th>
                  <th className="sortable-th" onClick={() => handleSort("symbol")}>
                    Symbol {sortIndicator("symbol")}
                  </th>
                  <th className="sortable-th" onClick={() => handleSort("quantity")}>
                    Quantity {sortIndicator("quantity")}
                  </th>
                  <th className="sortable-th" onClick={() => handleSort("price")}>
                    Price {sortIndicator("price")}
                  </th>
                  <th className="sortable-th" onClick={() => handleSort("value")}>
                    Value {sortIndicator("value")}
                  </th>
                  <th className="sortable-th" onClick={() => handleSort("tradeTimestamp")}>
                    Time (IST) {sortIndicator("tradeTimestamp")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const qty = Number(row.quantity) || 0;
                  const price = Number(row.price) || 0;
                  const value = qty * price;
                  const isHighlighted = highlightedIds.has(row.tradeId);

                  return (
                    <tr
                      key={row.tradeId}
                      className={isHighlighted ? "row-highlight" : undefined}
                    >
                      <td className="mono-id">{row.tradeId}</td>
                      <td>{row.client}</td>
                      <td>
                        <span className="symbol-pill">{row.symbol}</span>
                      </td>
                      <td>{qty.toLocaleString("en-IN")}</td>
                      <td>₹{price.toFixed(2)}</td>
                      <td>₹{value.toFixed(2)}</td>
                      <td>{formatIST(row.tradeTimestamp)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <footer className="pagination-bar">
          <div>
            Page {safePage} of {totalPages}
          </div>
          <div className="pagination-actions">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn-secondary"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="btn-secondary"
            >
              Next
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}