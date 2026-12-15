# Deriv Command Center

A mobile-friendly Deriv dashboard with a live tick monitor, digit frequency, Even/Odd history, an external bot-file inspection panel, and a Deriv OAuth trading connection.

## Included

- Live public market tick feed and history.
- Market selector for Volatility and Jump symbols.
- Digit 0–9 frequency, Even/Odd percentages/history, last digit and tick tape.
- Persistent mobile bot-control dock while scrolling through analysis.
- Deriv OAuth 2.0 Authorization Code + PKCE. The access token stays on the server in an HTTP-only session cookie; it is not placed in browser storage.
- Demo account selection and authenticated trading WebSocket.
- Strategy: Over 2, duration 1 tick; enter only when BOTH of the last two final digits are in {0,1,2}. This check is performed before every normal entry.
- If a normal Over 2 contract loses, the next market tick triggers two recovery contracts together: DIGITOVER barrier 5 and DIGITUNDER barrier 5. Each recovery contract uses the same recovery stake (current stake × the configured Martingale multiplier).
- The bot tracks both recovery contracts separately. The win target counts profitable contracts. After the recovery pair settles, a positive combined result resets the next normal stake to the configured base stake; a non-positive combined result leaves the increased stake in place. A configurable maximum stake cap is applied to each contract; if the next recovery stake would exceed it, the bot stops before buying the pair.
- Pause/stop prevents new entries. Already submitted/open contracts continue to be monitored until settlement.
- JSON settings can prefill common fields. XML/JSON/TXT files can be loaded and inspected.

## Important limitations

- This is a personal trading dashboard, not the Deriv website.
- Imported Blockly XML is inspected/displayed but arbitrary third-party Blockly XML is **not executed**. Running arbitrary imported workspaces requires a separate, validated Blockly-to-strategy translator. The built-in Over 2/recovery strategy is the executable strategy in this build.
- Automated trading can lose money. The paired recovery opens two contracts and therefore risks twice the per-contract recovery stake. The strategy is not a guarantee of recovery or profit.
- Start with a Deriv demo account. Live-account trading is disabled by default.
- The host's default in-memory session store is suitable only for a first test. A production deployment should use a persistent session store and private access controls.

## Deploy on Render (recommended for this project)

This project uses an Express/Node server for OAuth, account selection and authenticated trading. A static-only Netlify deploy cannot run that server, so the Connect Deriv button will not work on a static-only deployment. Use a Node web-service host such as Render for the complete app.

1. Extract this ZIP. Keep the whole `deriv-command-center` folder together; do not upload only `public/index.html`.
2. Put the folder in a GitHub repository (the `render.yaml` blueprint is included).
3. In Render, create a new Blueprint and connect that repository. Render will read `render.yaml` and create the Node web service.
4. After Render gives the service its public HTTPS address, open the service's Environment settings and set:
   - `DERIV_CLIENT_ID` = your Deriv OAuth application ID.
   - `DERIV_REDIRECT_URI` = `https://YOUR-SERVICE.onrender.com/oauth/callback` (replace with your actual Render hostname).
   - Keep `ALLOW_REAL_TRADING` set to `false` while testing.
5. In your Deriv developer application's OAuth settings, register that exact redirect URI, including `/oauth/callback`. The URL must match exactly.
6. Redeploy/restart the service after setting environment variables, then open the Render URL and tap **Connect Deriv**.
7. Select a DEMO account, tap **Use selected account**, and verify that the trading connection is ready. Keep live trading disabled until the complete flow has been tested on demo.

## Local development

Requires Node.js 20 or newer.

```bash
cp .env.example .env
# Set DERIV_CLIENT_ID and a long random SESSION_SECRET in .env
npm install
npm start
```

Open `http://localhost:3000`. For local OAuth testing, register exactly `http://localhost:3000/oauth/callback` in the Deriv OAuth application and set the same value in `DERIV_REDIRECT_URI`.

## Environment variables

- `DERIV_CLIENT_ID`: Deriv OAuth application ID.
- `DERIV_REDIRECT_URI`: exact registered OAuth callback URL.
- `SESSION_SECRET`: long random secret.
- `PORT`: supplied by the host or defaults to 3000.
- `NODE_ENV=production`: enables secure cookies behind HTTPS.
- `ALLOW_REAL_TRADING=false`: keeps real-account selection and live trading locked. Do not change this during initial testing.
