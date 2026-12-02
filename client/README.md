# BSE Trades Dashboard

A mock BSE exchange API and a live trades dashboard.

A full BSE pull can take up to 15 minutes, but the network kills any HTTP connection held open for more than 30 seconds. This project solves that by never holding one connection for the whole job: the pull runs in the background, trades are stored in MongoDB, and the open dashboard is updated by the server with Server-Sent Events (SSE). No page refresh, no polling loop, no cron job or scheduler.

Built for the Arham Fintech Technical Assessment (Software Engineer).

## Architecture in short

```
React dashboard  <--SSE (live updates)--  Backend server  --saves-->  MongoDB
       |                                       |   ^
       +--normal request (trades + status)---->+   |
                                                   |
                Mock BSE API  --webhook (after delay)-+
                Backend --"start pull" request--> Mock BSE API
```

1. **Start:** clicking **Pull now** sends a normal request to the backend. The backend records a pull job, asks the mock BSE API to start, and replies immediately. No connection waits for the pull.
2. **Wait:** the mock BSE API accepts the request and waits for the configured delay (60 seconds by default, 15 minutes for the full scenario).
3. **Deliver:** after the delay, the mock sends the trades to the backend's webhook. It retries if the delivery fails.
4. **Store:** the backend saves the trades in MongoDB (unique `tradeId`, so a repeated pull creates no duplicates) and marks the job as completed.
5. **Announce:** the backend tells every open dashboard over SSE. The page updates with no refresh and no polling.
6. **Open or reconnect:** when the dashboard opens (or reconnects after a dropped line), it makes one normal request and gets the stored trades plus the current pull status from MongoDB. It never waits for a pull, so it opens instantly, even in the middle of one.

The SSE line is closed and reopened every 25 seconds and a heartbeat is sent every 10 seconds, so the live line never reaches the 30-second limit.

The architecture note and diagram are in [`docs/`](./docs).

## Project structure

```
bse-trades-dashboard/
  mock-bse/   Mock BSE API (seeded trades, configurable delay, webhook delivery)
  server/     Backend: starts pulls, receives the webhook, saves to MongoDB, sends SSE
  client/     React dashboard (Vite)
  docs/       Architecture note and diagrams
  README.md
```

## Prerequisites

- Node.js LTS and npm (<<write your version, run `node -v`>>)
- MongoDB running locally on the default port 27017 (or a MongoDB Atlas connection string)
- Git

## Setup and run

Open **three terminals**, one per app. Start MongoDB first.

### 1. Mock BSE API (port 4000)

```
cd mock-bse
npm install
copy .env.example .env
npm start
```

macOS / Linux: use `cp .env.example .env` instead of `copy`.

Expected output: `Listening on port 4000 (defaultDelay=60s)`.

### 2. Backend (port 5000)

```
cd server
npm install
copy .env.example .env
npm run dev
```

Expected output: `Connected to MongoDB` and `Listening on port 5000`.

### 3. Dashboard (port 5173)

```
cd client
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

## Settings

Each app has a `.env.example`. Copy it to `.env` and adjust if needed.

**server/.env**

| Setting | Default | Meaning |
| --- | --- | --- |
| PORT | 5000 | Backend port |
| MONGODB_URI | mongodb://localhost:27017/bse_trades | MongoDB connection string |
| BSE_BASE_URL | http://localhost:4000 | Address of the mock BSE API |
| PUBLIC_WEBHOOK_URL | http://localhost:5000/webhooks/bse/trades | Address the mock calls to deliver trades |
| WEBHOOK_SECRET | bse_demo_secret_123 | Shared secret that must match on the mock and the backend (change it outside demos) |
| SSE_CYCLE_SECONDS | 25 | The live SSE line is reopened before the 30-second network limit |
| HEARTBEAT_SECONDS | 10 | Interval of the keep-alive message on the SSE line |
| AUTO_PULL_ON_START | false | If true, one pull starts when the backend boots (not a recurring schedule) |
| CLIENT_URL | http://localhost:5173 | Allowed dashboard origin |

**mock-bse/.env**

| Setting | Meaning |
| --- | --- |
| PORT | Port of the mock (4000) |
| delay setting | Time before the trades are delivered: about 60 seconds for testing, 900 seconds for the full 15-minute scenario (<<write the exact variable name from mock-bse/.env.example>>) |
| WEBHOOK_SECRET | Must be the same as in server/.env |

## How to use and test it

1. Start MongoDB, the mock, the backend and the dashboard.
2. Open http://localhost:5173. The dashboard opens instantly with the trades already stored.
3. Click **Pull now**. The button changes to "Pull running..." and shows the job and the expected finish time.
4. Wait for the delay. When the pull finishes, the banner changes to "Last pull completed", the button returns to normal and the new trades appear on the open page without a refresh.
5. Open the dashboard in a second tab during a pull. It shows the same trades and the same status.
6. Click Pull now again after it finishes. Trades with an existing `tradeId` are not duplicated. Each new pull from the mock adds 200 new trades to simulate new trades arriving.
7. Stop and restart the backend while the page is open. The dashboard shows it is reconnecting and recovers with the full list.

For the full 15-minute scenario, set the mock's delay to 900 seconds and run a pull. The dashboard can be opened, refreshed or reconnected at any time during it.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/getTrades` (mock, port 4000) | The mock BSE trades endpoint (<<confirm how it is called>>) |
| POST | (mock) | Accepts a pull request with a callback URL and delivers the trades to it after the delay |
| POST | `/webhooks/bse/trades` (backend) | Receives the trades from the mock; checks the shared secret |
| GET | <<read route, e.g. /api/trades>> (backend) | Returns stored trades and the current pull status from MongoDB |
| POST | <<pull route, e.g. /api/pull>> (backend) | Starts a pull and returns immediately; refused while one is running |
| GET | <<events route, e.g. /api/events>> (backend) | SSE stream with live updates |

## Data model

- **trades:** `tradeId` (unique), `client`, `symbol`, `quantity`, `price`, `tradeTimestamp`, plus `pullId`, `batchSeq` and `receivedAt`.
- **pulls:** `jobId`, `status`, `requestedAt`, `expectedAt`, `completedAt`, `tradesReceived`, `newTradesInserted`, `batchSeq`, `error`.

## Design decisions

- **Background pull with a webhook:** a request to start a pull returns at once and the mock calls back when the data is ready, so no connection is held open for the 15 minutes.
- **SSE and not WebSocket:** the browser only needs to listen. The server announces and the browser never has to talk back over the live line. A button click is a normal request. SSE is simpler and reconnects by itself.
- **Reload after a reconnect:** SSE only reports what happens from now on, so after a dropped line the dashboard reads the stored trades again with a normal request. Nothing is missed.
- **Status lives on the server:** a new browser knows nothing, so the pull status is kept by the backend and returned together with the trades. Every browser shows the same status, and a second pull is refused while one is running.
- **MongoDB as the single source of truth:** the dashboard reads only from the database, so it opens instantly and never waits for a pull.

## Known limitations

- A pull that never completes (for example, the mock or the backend restarts in the middle of a pull) stays marked as "running" in the `pulls` collection and keeps the Pull now button disabled until the record is cleared. A time-out that marks such a job as failed is the next improvement.
- A pending delivery is held in the mock's memory, so restarting the mock during a pull loses it.
- <<If you have not fixed it: the "new trades added" counter in the banner shows 0 even when new trades were saved; the stored data and the total are correct.>>
- Trades are saved one by one. A bulk write would be faster for large volumes.
- Only one backend instance is supported, because the list of connected browsers is kept in memory.
- No login or user roles (out of scope).

## Author

Alok Gupta - [github.com/alokgupta2306](https://github.com/alokgupta2306/BSE-trades)
