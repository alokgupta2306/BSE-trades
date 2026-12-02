# Architecture Note - BSE Trades Dashboard

## 1. The problem

The BSE API takes up to 15 minutes to deliver a full set of trades, but the network kills any HTTP connection held open for more than 30 seconds. A dashboard that calls the API and waits would never receive the data. The dashboard must also open instantly and show the trades already pulled, even while a pull is running, and it must update by itself when new trades arrive: no page refresh, no polling loop, no cron job or scheduler.

## 2. The design in one paragraph

No connection is ever held for the whole job. Clicking **Pull now** sends a normal request that returns at once. The backend asks the mock BSE API to start and gives it a callback address. The mock waits for the configured delay and then delivers the trades to the backend's webhook. The backend saves them in MongoDB and tells every open dashboard over SSE. The dashboard reads only from MongoDB (through the backend), so it opens instantly and never waits for a pull.

## 3. Diagram

```mermaid
flowchart LR
  UI["React Dashboard (browser, port 5173)"]
  BE["Backend Server (Node + Express, port 5000)"]
  DB[("MongoDB: bse_trades")]
  BSE["Mock BSE API (port 4000)"]

  UI -- "Open or reconnect: normal request for stored trades and pull status" --> BE
  UI -- "Pull now: normal request, returns immediately" --> BE
  BE -- "Start pull request with callback URL" --> BSE
  BSE -- "Webhook with trades after the delay, retried on failure" --> BE
  BE -- "Save trades (unique tradeId) and the pull job" --> DB
  BE -- "Read stored trades and status" --> DB
  BE -- "SSE live line: pull started, pull completed, pull failed" --> UI
```

## 4. One full pull

```mermaid
sequenceDiagram
  participant U as Dashboard
  participant B as Backend
  participant D as MongoDB
  participant M as Mock BSE

  U->>B: Open page: request stored trades and status
  B->>D: Read trades and latest pull job
  D-->>B: Trades and status
  B-->>U: Trades and status (page is shown instantly)
  U->>B: Open SSE line
  U->>B: Pull now
  B->>D: Create pull job (running)
  B->>M: Start pull, callback URL
  B-->>U: Started (reply is immediate)
  B-->>U: SSE: pull running
  Note over M: Waits for the delay (60 s test, 900 s full)
  M->>B: Webhook with trades and shared secret
  B->>D: Save trades, mark pull completed
  B-->>U: SSE: pull completed
  Note over U: New trades and totals appear, no refresh
```

## 5. When the live line is cut

```mermaid
sequenceDiagram
  participant U as Dashboard
  participant B as Backend
  participant D as MongoDB

  Note over U,B: The SSE line is reopened every 25 s, before the 30 s limit, or the network cuts it
  U->>U: Show Reconnecting
  U->>B: Reopen the SSE line
  U->>B: Request stored trades and status
  B->>D: Read
  D-->>B: Trades and status
  B-->>U: Full list and status
  U->>U: Show Live and keep listening
```

## 6. Why this design

- **Background pull with a webhook.** Starting a pull is a short request that returns immediately, and the mock calls back when the data is ready. No single request lasts longer than the 30-second limit, whether the pull takes 60 seconds or 15 minutes.
- **MongoDB is the source of truth.** Trades are saved as they arrive, and the dashboard only reads from the database. That is why it opens instantly with the trades already pulled, even in the middle of a pull. The pull writes, the page reads, and neither waits for the other.
- **SSE, not WebSocket.** The browser only listens and the server only announces, so one-way is enough. A button click is a normal request. SSE is simpler than WebSocket and the browser reconnects by itself.
- **Normal request plus SSE.** A normal request gets what already exists (on open and on reconnect). SSE brings what arrives next. The live line only reports what happens from now on, so after any interruption the page reloads the full list and nothing is missed.
- **Keeping the live line under the limit.** The SSE line is closed and reopened every 25 seconds and a heartbeat is sent every 10 seconds, so it never reaches the 30-second cut and does not look idle.
- **Status is kept by the server.** A freshly opened browser knows nothing, so the backend keeps the pull job (running, completed or failed) and returns it with the trades. Every browser shows the same status, and a second pull is refused while one is running.
- **No duplicates.** `tradeId` is unique, so a repeated pull does not create the same trade twice.
- **No scheduler.** A pull starts only when someone clicks **Pull now**. With `AUTO_PULL_ON_START=true` a single pull can also start when the backend boots, which is a one-time trigger and not a recurring schedule.

## 7. Known limitations and next steps

- A pull that never completes (for example, the mock or the backend restarts mid-pull) stays marked as running and keeps the button disabled. A time-out that marks such a job as failed is the next improvement.
- A pending delivery is held in the mock's memory, so restarting the mock during a pull loses it.
- Trades are saved one by one. A bulk write would be faster for large volumes.
- Only one backend instance is supported, because the list of connected browsers is kept in memory.
- <<If not fixed: the "new trades added" counter in the banner shows 0 even though new trades are saved; the stored data and the total are correct.>>
- No login or user roles (out of scope).
