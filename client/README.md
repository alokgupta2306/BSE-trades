BSE Trades Dashboard

A mock BSE exchange API and a live trades dashboard. The BSE pull can take up to 15 minutes, but the network kills any HTTP connection held open for more than 30 seconds. This project handles that by running the pull in the background, storing trades in MongoDB, and pushing updates to the open dashboard.

Built for the Arham Fintech Technical Assessment (Software Engineer).

Lines marked [CHECK] must be matched against your real code before you submit. Delete this note and the markers when done.

How it works (short version)
The backend pulls trades from the mock BSE API page by page in the background, so no single request stays open for long.
Every trade is saved in MongoDB (unique tradeId, so a repeated pull creates no duplicates).
When the dashboard opens, it makes one normal request and shows the stored trades and the current pull status instantly, even in the middle of a pull.
The backend then announces new trades over SSE (Server-Sent Events). No page refresh, no polling, no scheduler.
If the live connection drops, the dashboard reconnects and reloads the full list with a normal request.

Full design and diagram: see docs/.

Project structure
bse-trades-dashboard/
  mock-bse/     Mock BSE API (GET /getTrades, seeded trades, configurable delay)
  server/       Backend: runs the pull, saves to MongoDB, serves trades, sends SSE
  client/       React dashboard   [CHECK: folder name]
  docs/         Architecture note and diagrams
  README.md
Prerequisites
Node.js (LTS) and npm [CHECK: write your Node version, e.g. v20 or v22]
MongoDB: local Community Server, or a free Atlas cluster
Git
Setup and run

Open three terminals (one per app) and start MongoDB first.

1. MongoDB

Make sure MongoDB is running locally (default mongodb://localhost:27017), or have your Atlas connection string ready.

2. Mock BSE API (port 4000)
cd mock-bse
npm install
copy .env.example .env     (macOS/Linux: cp .env.example .env)
npm start

You should see: Mock BSE running on http://localhost:4000.

3. Backend (port 5000)
cd server
npm install
copy .env.example .env     (macOS/Linux: cp .env.example .env)
npm run dev

You should see: MongoDB connected and Server running on http://localhost:5000.

4. Dashboard
cd client
npm install
npm run dev

Open the link printed in the terminal in your browser. [CHECK: write the exact link, e.g. http://localhost:5173]

Settings

Copy each .env.example to .env. [CHECK: replace the names below with the exact names in your .env.example files]

App	Setting	Meaning
mock-bse	PORT	Port of the mock API (4000)
mock-bse	delay setting	Time for a full pull. Use a short value (about 10 seconds) for testing and 900 seconds (15 minutes) for the real demo
server	PORT	Port of the backend (5000)
server	MONGO_URI	MongoDB connection string
server	mock API URL	Address of the mock, e.g. http://localhost:4000
client	API base URL	Address of the backend, e.g. http://localhost:5000
How to test it
Start all parts and open the dashboard. It should open instantly.
Click Pull now. The status changes to pulling and the button is disabled.
Watch trades appear in the table with no refresh.
Refresh the page or open a second tab in the middle of the pull. Both should show the trades so far and the same status.
Click Pull now again when a pull has finished. No duplicate trades should be added.
Stop and restart the backend while the page is open. The dashboard should show reconnecting, then recover with the full list.

For the real scenario, set the delay to 900 seconds and run once.

API routes

[CHECK: confirm every route and message name from your code]

Method	Path	Purpose
GET	/getTrades (mock, port 4000)	Returns seeded trades for one page. [CHECK: how the page is passed]
GET	trades route (backend)	Returns stored trades and current status. Reads only from MongoDB, never waits for a pull.
POST	pull route (backend)	Starts a pull and returns immediately. Refused while a pull is running.
GET	events route (backend)	SSE stream: pull started, new trades, pull finished, pull failed.
Design decisions

[Write these three in your own words, one or two sentences each. They are what you will be asked about.]

Why a background pull: ...
Why SSE and not WebSocket: ...
Why reload with a normal request after a reconnect: ...
Known limitations

[Write 2 or 3 honest points, for example: the pull status is kept in server memory, so a restart mid-pull loses it; only one backend instance is supported; the table shows trades in chunks.]

...
Author

Alok Gupta - GitHub: github.com/alokgupta2306